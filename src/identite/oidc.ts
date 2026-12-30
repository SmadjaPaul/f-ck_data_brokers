import { genericOAuth } from 'better-auth/plugins/generic-oauth';
import { z } from 'zod';
import type { Base } from '../base/ouvrir.js';
import type { Compte } from '../base/schema.js';
import { hacher } from '../coeur/empreinte.js';
import type { Config } from '../config.js';
import { ligne } from '../lettres/commun.js';

const Decouverte = z.object({ userinfo_endpoint: z.string().optional(), scopes_supported: z.array(z.string()).optional() });
const Revendications = z.object({
  sub: z.string().min(1).max(255), iss: z.string().optional(), name: z.string().optional(), preferred_username: z.string().optional(), email: z.string().optional(),
  groups: z.union([z.array(z.unknown()), z.string()]).optional(),
});

interface Entrant { nom: string; courriel: string; role: 'personne' | 'admin' }

/**
 * L'annuaire externe. La personne est désignée par « émetteur + sujet », jamais par son adresse e-mail :
 * Better Auth reçoit une adresse factice tirée de ces deux-là et ne relie jamais deux comptes.
 * `exclure` reçoit cette adresse quand l'annuaire vient de dire que la personne n'a plus sa place ici.
 */
export async function oidc(config: Config, base: Base, exclure: (adresse: string) => Promise<void>) {
  const emetteur = config.OIDC_EMETTEUR!.replace(/\/+$/, '');
  const adresse = `${emetteur}/.well-known/openid-configuration`;
  const decouvrir = async () => Decouverte.parse(await (await fetch(adresse, { signal: AbortSignal.timeout(10_000) })).json());
  const connue = await decouvrir().catch(() => null);
  const scopes = ['openid', 'profile', 'email'];
  // Certains annuaires refusent un « scope » qu'ils n'annoncent pas.
  if (!connue?.scopes_supported || connue.scopes_supported.includes('groups')) scopes.push('groups');

  /** Ce que l'annuaire vient de dire, gardé le temps d'ouvrir la session. */
  const entrants = new Map<string, Entrant>();
  const dedans = (listes: readonly string[], groupes: readonly string[]) => listes.includes('*') || groupes.some((g) => listes.includes(g));

  const plugin = genericOAuth({
    config: [{
      providerId: 'oidc',
      clientId: config.OIDC_CLIENT_ID!,
      clientSecret: config.OIDC_CLIENT_SECRET!,
      discoveryUrl: adresse,
      requireIdTokenVerification: true,
      pkce: true,
      scopes,
      accountSubject: ({ tokens }) => {
        const c = lire(tokens.idToken);
        return `${c.iss}#${c.sub}`;
      },
      // Better Auth a déjà vérifié la signature, l'émetteur, l'audience et le « nonce » du jeton.
      getUserInfo: async (tokens) => {
        if (!tokens.idToken) return null;
        const jeton = lire(tokens.idToken);
        let plus: object = {};
        let complet = true;
        const { userinfo_endpoint: infos } = await decouvrir();
        if (infos && tokens.accessToken) {
          const reponse = await fetch(infos, { headers: { authorization: `Bearer ${tokens.accessToken}` }, signal: AbortSignal.timeout(10_000) });
          const lues = reponse.ok ? Revendications.safeParse(await reponse.json()) : null;
          if (lues?.success && lues.data.sub === jeton.sub) plus = lues.data;
          else complet = false;
        }
        const tout = Revendications.parse({ ...jeton, ...plus });
        const groupes = [tout.groups ?? []].flat().filter((g): g is string => typeof g === 'string');
        const admin = dedans(config.OIDC_GROUPES_ADMIN, groupes);
        // Sans le bon groupe : refus, à chaque connexion, et aucun compte créé.
        const email = `${hacher(`${jeton.iss}#${jeton.sub}`).slice(0, 40)}@oidc.invalid`;
        if (!admin && !dedans(config.OIDC_GROUPES, groupes)) {
          // Une panne de l'annuaire refuse l'entrée, mais ne coupe rien.
          if (complet) await exclure(email);
          return null;
        }
        // Un annuaire peut donner un nom vide.
        const nom = [tout.name, tout.preferred_username].map((n) => ligne(n ?? '').slice(0, 80)).find(Boolean) ?? 'Sans nom';
        entrants.set(email, { nom, courriel: (tout.email ?? '').slice(0, 320), role: admin ? 'admin' : 'personne' });
        return { id: jeton.sub, sub: jeton.sub, email, emailVerified: false, name: nom };
      },
    }],
  });

  function lire(jeton: string | undefined) {
    return Revendications.parse(JSON.parse(Buffer.from(jeton?.split('.')[1] ?? '', 'base64url').toString('utf8')));
  }

  return {
    plugin,
    /** À l'ouverture d'une session : crée le compte s'il est neuf, remet à jour nom et rôle sinon. */
    async compte(id: string, maintenant: number): Promise<Compte | undefined> {
      const user = await (base as unknown as import('kysely').Kysely<{ auth_user: { id: string; email: string } }>).selectFrom('auth_user').select('email').where('id', '=', id).executeTakeFirst();
      const vu = user && entrants.get(user.email);
      if (!user || !vu) return undefined;
      entrants.delete(user.email);
      return base.insertInto('comptes').values({ id, ...vu, cree: maintenant, vu: maintenant })
        .onConflict((c) => c.column('id').doUpdateSet(vu)).returningAll().executeTakeFirst();
    },
  };
}
