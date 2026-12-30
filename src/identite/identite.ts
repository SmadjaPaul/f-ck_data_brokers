import { passkey } from '@better-auth/passkey';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError, getSessionFromCtx } from 'better-auth/api';
import { getMigrations } from 'better-auth/db/migration';
import type { Kysely } from 'kysely';
import type { Base } from '../base/ouvrir.js';
import type { Compte } from '../base/schema.js';
import { hacher, nouvelId } from '../coeur/empreinte.js';
import type { Config } from '../config.js';
import { Souci } from '../erreurs.js';
import type { Horloge } from '../horloge.js';
import { inviter, lireInvitation, prendreInvitation } from './invitations.js';
import { oidc } from './oidc.js';

export interface Session { id: string; compte: Compte }
export interface Cle { id: string; nom: string; cree: number }

const DOUZE_HEURES = 12 * 3600;
export const NOM_PROVISOIRE = 'Administrateur';
/** Les seules portes de Better Auth ouvertes au navigateur. Tout le reste répond 404. */
const PORTES = {
  oidc: ['GET /api/auth/callback/oidc'],
  passkey: [
    'GET /api/auth/passkey/generate-register-options', 'POST /api/auth/passkey/verify-registration',
    'GET /api/auth/passkey/generate-authenticate-options', 'POST /api/auth/passkey/verify-authentication',
  ],
} as const;

export interface Depart { base: Base; config: Config; horloge: Horloge; journaliser: (message: string) => void }

async function noter(base: Base, horloge: Horloge, compteId: string, acteur: string, action: string): Promise<void> {
  await base.insertInto('journal').values({ id: nouvelId(), compte_id: compteId, quand: horloge(), acteur, action, detail: '' }).execute();
}

/**
 * La connexion. Better Auth tient les sessions et les clés ; nous tenons `comptes`, qui seul donne le droit d'entrer.
 * Un compte suspendu ou supprimé est refusé à la requête suivante, sans attendre la fin de sa session.
 */
export async function creerIdentite({ base, config, horloge, journaliser }: Depart) {
  const mode = config.OIDC_EMETTEUR ? 'oidc' as const : 'passkey' as const;
  const url = new URL(config.URL_PUBLIQUE);
  const compteDe = (id: string): Promise<Compte | undefined> => base.selectFrom('comptes').selectAll().where('id', '=', id).executeTakeFirst();
  /**
   * L'annuaire refuse quelqu'un qu'il laissait entrer : ses sessions et ses agents sont coupés, ses accords tombent.
   * L'état du compte ne change pas : s'il revient dans un groupe il se reconnecte, sauf si l'administrateur l'a suspendu.
   */
  const exclure = async (adresse: string): Promise<void> => {
    const user = await (base as unknown as Kysely<{ auth_user: { id: string; email: string } }>).selectFrom('auth_user').select('id').where('email', '=', adresse).executeTakeFirst();
    if (!user || !(await compteDe(user.id))) return;
    await base.deleteFrom('jetons').where('compte_id', '=', user.id).execute();
    await base.updateTable('lettres').set({ etat: 'a_confirmer', empreinte_confirmee: null, confirmee: null }).where('compte_id', '=', user.id).where('etat', '=', 'confirmee').execute();
    await fermerSessions(user.id);
    await noter(base, horloge, user.id, 'service', 'refusé par l’annuaire : agents coupés, envois à confirmer de nouveau');
  };
  const annuaire = mode === 'oidc' ? await oidc(config, base, exclure) : null;

  const refuser = (message: string): APIError => new APIError('BAD_REQUEST', { message });
  const cles = passkey({
    rpID: url.hostname,
    rpName: 'Chasse aux fantômes',
    origin: url.origin,
    // La clé est le seul facteur : elle doit vérifier la personne (empreinte, visage ou code).
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    schema: { passkey: { modelName: 'auth_passkey' } },
    registration: {
      requireSession: false,
      // Sans session, seul un lien d'invitation valide permet d'enregistrer une clé. Il voyage en en-tête, pas dans l'URL.
      resolveUser: async ({ ctx }) => {
        const invitation = await lireInvitation(base, horloge, ctx.headers?.get('x-invitation') ?? '');
        if (!invitation) throw refuser('Ce lien n’est plus valable.');
        return { id: invitation.compte_id ?? invitation.id, name: invitation.nom, displayName: invitation.nom };
      },
      afterVerification: async ({ ctx, user }) => {
        const secret = ctx.headers?.get('x-invitation');
        if (!secret) {
          // Une clé de plus : il faut être déjà chez soi.
          const session = await getSessionFromCtx(ctx);
          if (session?.user.id !== user.id || (await compteDe(user.id))?.etat !== 'actif') throw refuser('Connectez-vous d’abord.');
          await noter(base, horloge, user.id, 'personne', 'clé d’accès ajoutée');
          return;
        }
        // On regarde avant de prendre : un lien ouvert par erreur depuis un autre compte n'est pas perdu.
        const visee = await lireInvitation(base, horloge, secret);
        const invitation = visee && (visee.compte_id ?? visee.id) === user.id ? await prendreInvitation(base, horloge, secret) : undefined;
        if (!invitation) throw refuser('Ce lien n’est plus valable.');
        if (invitation.compte_id) return noter(base, horloge, user.id, 'personne', 'clé d’accès ajoutée avec un lien de récupération');
        await ctx.context.adapter.create({
          model: 'user', forceAllowId: true,
          data: { id: user.id, name: invitation.nom, email: `${user.id}@cle.invalid`, emailVerified: false, createdAt: new Date(), updatedAt: new Date() },
        });
        await base.insertInto('comptes').values({ id: user.id, nom: invitation.nom, courriel: '', role: invitation.role, cree: horloge(), vu: horloge() }).execute();
      },
    },
  });

  const options = {
    appName: 'Chasse aux fantômes',
    baseURL: config.URL_PUBLIQUE,
    basePath: '/api/auth',
    secret: config.CLE,
    // Le même Kysely que le reste. Pas de transaction : SQLite n'a qu'une connexion, nos écritures s'y bloqueraient.
    database: { db: base as unknown as Kysely<Record<string, never>>, type: config.DATABASE_URL.startsWith('sqlite:') ? 'sqlite' as const : 'postgres' as const, transaction: false },
    emailAndPassword: { enabled: false },
    telemetry: { enabled: false },
    logger: { level: 'error' as const, log: (_: string, message: string) => journaliser(`connexion : ${message}`) },
    onAPIError: { errorURL: `${config.URL_PUBLIQUE}/refus` },
    user: { modelName: 'auth_user' },
    session: { modelName: 'auth_session', expiresIn: DOUZE_HEURES, disableSessionRefresh: true, cookieCache: { enabled: false } },
    account: { modelName: 'auth_account', accountLinking: { enabled: false }, updateAccountOnSignIn: false },
    verification: { modelName: 'auth_verification' },
    // Sans adresse de client sûre, sa limite est un seul compteur pour tout le monde : une personne bloquerait les autres.
    // Il n'y a ni mot de passe ni code court à deviner ici. Et aucune adresse IP n'est gardée.
    rateLimit: { enabled: false },
    advanced: { cookiePrefix: 'fantomes', useSecureCookies: url.protocol === 'https:', ipAddress: { disableIpTracking: true } },
    databaseHooks: {
      // Les jetons de l'annuaire ne servent plus après la connexion : on ne les garde pas.
      account: { create: { before: async (compte) => ({ data: { ...compte, accessToken: null, refreshToken: null, idToken: null } }) } },
      session: {
        create: {
          before: async (session) => {
            const compte = await annuaire?.compte(session.userId, horloge()) ?? await compteDe(session.userId);
            if (compte?.etat !== 'actif') return false;
            await base.updateTable('comptes').set({ vu: horloge() }).where('id', '=', compte.id).execute();
          },
        },
      },
    },
    plugins: annuaire ? [annuaire.plugin] : [cles],
  } satisfies BetterAuthOptions;

  await (await getMigrations(options)).runMigrations();
  const auth = betterAuth(options);
  const contexte = await auth.$context;

  const api = async (chemin: string, headers: Headers, corps?: unknown): Promise<Response> => {
    const entetes = new Headers({ origin: url.origin, cookie: headers.get('cookie') ?? '', 'content-type': 'application/json' });
    return auth.handler(new Request(`${config.URL_PUBLIQUE}/api/auth${chemin}`, { method: 'POST', headers: entetes, body: JSON.stringify(corps ?? {}) }));
  };

  const supprimerUtilisateur = async (id: string): Promise<void> => {
    if (mode === 'passkey') await contexte.adapter.deleteMany({ model: 'passkey', where: [{ field: 'userId', value: id }] });
    await contexte.internalAdapter.deleteUser(id);
  };
  const fermerSessions = (id: string): Promise<void> => contexte.internalAdapter.deleteUserSessions(id);

  /** Le compte a pu disparaître entre-temps : on ne note que ce qui a changé, dans la même transaction. */
  const changerEtat = async (t: Base, compteId: string, etat: Compte['etat']): Promise<void> => {
    const { numUpdatedRows } = await t.updateTable('comptes').set({ etat }).where('id', '=', compteId).executeTakeFirst();
    if (Number(numUpdatedRows)) await noter(t, horloge, compteId, 'administrateur', etat === 'suspendu' ? 'compte suspendu' : 'compte réactivé');
  };
  /**
   * Avant de suspendre ou de supprimer : le compte est coupé ici, un geste à la fois, sur SQLite comme sur PostgreSQL.
   * Qui agit sur un autre doit encore administrer : il en reste donc un, même si deux se visent au même instant.
   */
  const couper = (par: string, compteId: string): Promise<void> => base.transaction().execute(async (t) => {
    await t.insertInto('globaux').values({ cle: 'administrateurs', valeur: '' }).onConflict((c) => c.column('cle').doNothing()).execute();
    // Cette écriture verrouille la ligne jusqu'à la fin de la transaction.
    await t.updateTable('globaux').set({ valeur: '' }).where('cle', '=', 'administrateurs').execute();
    const comptes = await t.selectFrom('comptes').select(['id', 'role', 'etat']).execute();
    const administre = (c: (typeof comptes)[number]) => c.role === 'admin' && c.etat === 'actif';
    if (par !== compteId) {
      if (!comptes.some((c) => c.id === par && administre(c))) throw new Souci('plusAdmin', 403);
    } else if (mode === 'passkey' && comptes.some((c) => c.id === par && c.role === 'admin')) {
      // Sans annuaire, un service sans administrateur ne pourrait plus inviter personne. Avec, il en désigne un autre.
      const autres = comptes.filter((c) => c.id !== par);
      if (autres.length && !autres.some(administre)) throw new Souci('seulAdmin');
    }
    // Qui part de lui-même emporte son journal.
    if (par === compteId) await t.updateTable('comptes').set({ etat: 'suspendu' }).where('id', '=', compteId).execute();
    else await changerEtat(t, compteId, 'suspendu');
  });

  /** Better Auth écrit une ligne par connexion commencée, même anonyme, et ne retire pas celles des clés abandonnées. */
  let purge = -Infinity;
  const purger = async (): Promise<void> => {
    if (Math.abs(horloge() - purge) < 60) return;
    purge = horloge();
    await contexte.adapter.deleteMany({ model: 'verification', where: [{ field: 'expiresAt', operator: 'lt', value: new Date() }] });
  };
  /** Un administrateur écarté a pu garder des liens d'avance pour revenir. On ne sait pas de qui vient un lien : tous tombent. */
  const annulerLiens = async (): Promise<void> => { await base.deleteFrom('invitations').where('prise', 'is', null).execute(); };

  return {
    mode,
    /** Au démarrage : sans aucun compte, un lien à usage unique pour le premier administrateur, dans le journal seulement. */
    async amorcer(): Promise<void> {
      if (mode !== 'passkey' || await base.selectFrom('comptes').select('id').limit(1).executeTakeFirst()) return;
      await base.deleteFrom('invitations').where('prise', 'is', null).execute();
      const secret = await inviter(base, horloge, { nom: NOM_PROVISOIRE, role: 'admin' });
      journaliser(`Aucun compte. Pour créer le premier administrateur, ouvrez (une seule fois) : ${config.URL_PUBLIQUE}/cle#${secret}`);
    },
    async session(headers: Headers): Promise<Session | null> {
      const lue = await auth.api.getSession({ headers });
      if (!lue) return null;
      const compte = await compteDe(lue.user.id);
      return compte?.etat === 'actif' ? { id: lue.session.id, compte } : null;
    },
    /** Envoie vers l'annuaire. */
    async entrer(): Promise<Response> {
      if (mode !== 'oidc') throw new Souci('pageInconnue', 404);
      await purger();
      const reponse = await api('/sign-in/social', new Headers(), { provider: 'oidc', callbackURL: `${config.URL_PUBLIQUE}/`, errorCallbackURL: `${config.URL_PUBLIQUE}/refus` });
      const lu = await reponse.json().catch(() => ({})) as { url?: string };
      if (!lu.url) throw new Souci('annuaireMuet');
      const entetes = new Headers(reponse.headers);
      entetes.delete('content-type');
      entetes.delete('content-length');
      entetes.set('location', lu.url);
      return new Response(null, { status: 303, headers: entetes });
    },
    async deconnecter(headers: Headers): Promise<string[]> {
      return (await api('/sign-out', headers)).headers.getSetCookie();
    },
    /** null : ce chemin n'est pas ouvert. */
    porte(requete: Request): Promise<Response> | null {
      const demande = `${requete.method} ${new URL(requete.url).pathname}`;
      return (PORTES[mode] as readonly string[]).includes(demande) ? purger().then(() => auth.handler(requete)) : null;
    },
    async cles(compteId: string): Promise<Cle[]> {
      if (mode !== 'passkey') return [];
      const lues = await contexte.adapter.findMany<{ id: string; name?: string | null; createdAt: Date | string }>({ model: 'passkey', where: [{ field: 'userId', value: compteId }] });
      return lues.map((c) => ({ id: c.id, nom: c.name ?? '', cree: Math.floor(new Date(c.createdAt).getTime() / 1000) })).sort((a, b) => a.cree - b.cree);
    },
    /** Ferme aussi les autres sessions du compte : l'une d'elles a pu être ouverte avec la clé retirée. */
    async retirerCle(compteId: string, id: string, headers: Headers): Promise<void> {
      const siennes = await this.cles(compteId);
      if (!siennes.some((c) => c.id === id)) throw new Souci('cleInconnue', 404);
      if (siennes.length < 2) throw new Souci('derniereCle');
      await contexte.adapter.delete({ model: 'passkey', where: [{ field: 'id', value: id }, { field: 'userId', value: compteId }] });
      // Better Auth n'en ferme qu'une centaine par appel.
      do await auth.api.revokeOtherSessions({ headers });
      while ((await auth.api.listSessions({ headers })).length > 1);
      await noter(base, horloge, compteId, 'personne', 'clé d’accès retirée');
    },
    /** Toute la trace du compte : sessions, clés, lien avec l'annuaire, puis le compte et ce qui est à lui. */
    async supprimer(par: string, compteId: string): Promise<void> {
      const compte = await compteDe(compteId);
      await couper(par, compteId);
      await supprimerUtilisateur(compteId);
      await base.deleteFrom('comptes').where('id', '=', compteId).execute();
      // Son invitation porte son nom : le compte en a gardé l'identifiant.
      await base.deleteFrom('invitations').where('id', '=', compteId).execute();
      if (compte?.role === 'admin') await annulerLiens();
    },
    async suspendre(par: string, compteId: string, suspendu: boolean): Promise<void> {
      if (suspendu) {
        await couper(par, compteId);
        await fermerSessions(compteId);
        if ((await compteDe(compteId))?.role === 'admin') await annulerLiens();
      } else await base.transaction().execute((t) => changerEtat(t, compteId, 'actif'));
    },
    inviter(nom: string, role: 'personne' | 'admin'): Promise<string> {
      const propre = nom.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 80);
      if (!propre) throw new Souci('donnezUnNom');
      return inviter(base, horloge, { nom: propre, role });
    },
    /** Le lien de récupération est écrit dans le journal de la personne : elle le verra. */
    async recuperer(compteId: string): Promise<string> {
      const compte = await compteDe(compteId);
      if (!compte) throw new Souci('compteInconnu', 404);
      await base.deleteFrom('invitations').where('compte_id', '=', compteId).where('prise', 'is', null).execute();
      const secret = await inviter(base, horloge, { nom: compte.nom, role: compte.role, compteId });
      await noter(base, horloge, compteId, 'administrateur', 'lien de récupération créé par l’administrateur');
      return secret;
    },
    /** Sert au CSRF : propre à la session, sans rien à garder en base. */
    cleCsrf: hacher(`csrf:${config.CLE}`),
  };
}
export type Identite = Awaited<ReturnType<typeof creerIdentite>>;
