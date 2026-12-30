/** L'application entière, avec de faux voisins, et un navigateur sans écran. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication, type Pieces } from '../src/application.js';
import type { Transport } from '../src/coeur/types.js';
import { lireConfig } from '../src/config.js';
import type { ValeursMessagerie } from '../src/web/types.js';
import { fauxAnnuaire } from './faux-annuaire.js';
import { creerCle, signer, type Cle } from './faux-cle.js';
import { baseNeuve, catalogue, fausseSource, FauxTransport } from './outils.js';

export const ORIGINE = 'http://localhost:8080';

export class FausseMessagerie {
  boites = new Map<string, ValeursMessagerie>();
  constructor(private readonly transport: FauxTransport, private readonly prets: Set<string>) {}
  async relier(id: string, v: ValeursMessagerie) { this.boites.set(id, v); this.prets.add(id); }
  async delier(id: string) { this.boites.delete(id); this.prets.delete(id); }
  async etat(id: string) { return this.prets.has(id) ? { reliee: true, adresse: this.boites.get(id)?.adresse } : { reliee: false }; }
}

export async function banc(env: Record<string, string> = {}, pieces: Partial<Pieces> | ((p: Pick<Pieces, 'config' | 'base'> & { horloge: () => number }) => Partial<Pieces>) = {}) {
  const annuaire = env['PASSKEY'] ? null : await fauxAnnuaire();
  const { base, url } = await baseNeuve();
  const config = lireConfig({
    DATABASE_URL: url,
    URL_PUBLIQUE: ORIGINE, CLE: 'x'.repeat(40), DONNEES: mkdtempSync(join(tmpdir(), 'donnees-')), PLANIFICATEUR: '0', MCP_ACTIF: '1',
    ...(annuaire ? { OIDC_EMETTEUR: annuaire.etat.emetteur, OIDC_CLIENT_ID: annuaire.client.id, OIDC_CLIENT_SECRET: annuaire.client.secret, OIDC_GROUPES: 'famille', OIDC_GROUPES_ADMIN: 'chefs' } : {}),
    ...env,
  });
  const transport = new FauxTransport();
  const prets = new Set<string>();
  const identiteTransport = transport.identite.bind(transport);
  // Comme le vrai : pas d'identité tant que la boîte n'est pas reliée (FauxTransport en donne toujours une).
  const reliee: Transport['identite'] = async (id, ref) => (prets.has(id) ? identiteTransport(id, ref) : null);
  transport.identite = reliee as typeof transport.identite;
  const messagerie = new FausseMessagerie(transport, prets);
  const temps = { t: Math.floor(Date.now() / 1000) };
  const journal: string[] = [];
  const application = await creerApplication({
    config, base, catalogue, transport, messagerie, horloge: () => temps.t, journaliser: (m) => journal.push(m),
    rediger: (genre, c) => ({ objet: `${genre} [${c.ref}]`, corps: `${genre} de ${c.profil.nom} à ${c.courtier.nom} ${c.motif ?? ''}` }),
    fiche: (id) => ({ demarche: [`Écrire à ${id}`], obstacles: [], sources: ['https://societe.example'] }),
    relever: async () => {}, fuites: fausseSource,
    ...(typeof pieces === 'function' ? pieces({ config, base, horloge: () => temps.t }) : pieces),
  });

  /** Ce que les navigateurs annoncent ; un test peut changer de langue. */
  const navigateurs = { langue: 'fr' };
  function navigateur() {
    const bocal = new Map<string, string>();
    async function aller(chemin: string, init: RequestInit = {}): Promise<Response> {
      const entetes = new Headers(init.headers);
      if (!entetes.has('accept-language')) entetes.set('accept-language', navigateurs.langue);
      if (bocal.size) entetes.set('cookie', [...bocal].map(([n, v]) => `${n}=${v}`).join('; '));
      const r = await application.app.fetch(new Request(new URL(chemin, ORIGINE), { ...init, headers: entetes, redirect: 'manual' }));
      for (const c of r.headers.getSetCookie()) {
        const [paire = ''] = c.split(';');
        const [nom = '', ...valeur] = paire.split('=');
        if (/max-age=0\b/i.test(c)) bocal.delete(nom); else bocal.set(nom, valeur.join('='));
      }
      return r;
    }
    const lire = async (chemin: string) => (await aller(chemin)).text();
    const csrf = async () => /name="csrf" value="([^"]+)"/.exec(await lire('/plus'))?.[1] ?? '';
    async function envoyer(chemin: string, champs: Record<string, string | string[]> = {}, plus: { origine?: string | null; csrf?: string } = {}) {
      const corps = new URLSearchParams({ csrf: plus.csrf ?? await csrf() });
      for (const [n, v] of Object.entries(champs)) for (const x of [v].flat()) corps.append(n, x);
      const origine = plus.origine === undefined ? ORIGINE : plus.origine;
      return aller(chemin, { method: 'POST', body: corps, headers: { 'content-type': 'application/x-www-form-urlencoded', ...(origine === null ? {} : { origin: origine }) } });
    }
    /** Le geste puis la page où il mène, comme un navigateur. */
    async function faire(chemin: string, champs: Record<string, string | string[]> = {}): Promise<string> {
      const r = await envoyer(chemin, champs);
      if (r.status !== 303) throw new Error(`${chemin} : ${r.status} ${await r.text()}`);
      return lire(r.headers.get('location')!);
    }
    return { bocal, aller, lire, csrf, envoyer, faire };
  }
  type Navigateur = ReturnType<typeof navigateur>;

  /** Le parcours OIDC en entier : départ, annuaire, retour. Rend le navigateur et l'adresse d'arrivée. */
  async function entrer(membre: { sub: string; name?: string; email?: string; groups?: string[] }, n: Navigateur = navigateur()) {
    annuaire!.etat.membre = { groups: ['famille'], name: `Personne ${membre.sub}`, ...membre };
    const depart = await n.aller('/connexion');
    const chez = await fetch(depart.headers.get('location')!, { redirect: 'manual' });
    const retour = await n.aller(chez.headers.get('location')!);
    const compte = await base.selectFrom('comptes').selectAll().where('nom', '=', annuaire!.etat.membre.name!).executeTakeFirst();
    return { n, retour, vers: retour.headers.get('location') ?? '', id: compte?.id ?? '' };
  }

  /** Les deux cérémonies de clé d'accès, comme le ferait la page. */
  async function appelCle(n: Navigateur, chemin: string, invitation: string | null, corps?: unknown) {
    return n.aller(`/api/auth/passkey/${chemin}`, {
      method: corps ? 'POST' : 'GET', ...(corps ? { body: JSON.stringify(corps) } : {}),
      headers: { origin: ORIGINE, ...(corps ? { 'content-type': 'application/json' } : {}), ...(invitation ? { 'x-invitation': invitation } : {}) },
    });
  }
  async function enregistrerCle(invitation: string | null, n: Navigateur = navigateur()) {
    const options = await appelCle(n, 'generate-register-options', invitation);
    if (!options.ok) return { n, statut: options.status, cle: null };
    const { cle, reponse } = creerCle(await options.json() as { challenge: string; rp: { id: string } }, ORIGINE);
    const r = await appelCle(n, 'verify-registration', invitation, { response: reponse, createSession: invitation !== null });
    return { n, statut: r.status, cle: r.ok ? cle : null };
  }
  async function entrerAvec(cle: Cle, n: Navigateur = navigateur()) {
    const o = await (await appelCle(n, 'generate-authenticate-options', null)).json() as { challenge: string };
    const r = await appelCle(n, 'verify-authentication', null, { response: signer(cle, o, 'localhost', ORIGINE) });
    return { n, statut: r.status };
  }

  const fermer = async () => { await application.arreter(); await annuaire?.fermer(); await base.destroy(); };
  return { navigateurs, config, base, annuaire: annuaire!, transport, messagerie, temps, journal, application, navigateur, entrer, appelCle, enregistrerCle, entrerAvec, fermer };
}
export type Banc = Awaited<ReturnType<typeof banc>>;

/** Profil, boîte et lettres préparées : de quoi remplir tous les écrans. */
export async function installer(n: ReturnType<Banc['navigateur']>, nom: string, societes: string[]) {
  await n.faire('/profil', { nom, courriels: `${nom.split(' ')[0]!.toLowerCase().replace(/[^a-z]/g, '')}x@example.org`, pays: 'FR', ville: '', codePostal: '' });
  await n.faire('/messagerie', { adresse: 'boite@example.org', motDePasse: 'mot de passe', preset: 'tls' });
  await n.faire('/demandes/preparer', { societe: societes });
}
