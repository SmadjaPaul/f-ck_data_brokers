import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** Un secret se lit dans NOM, ou dans le fichier désigné par NOM_FICHIER. */
function secrets(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const lus: Record<string, string | undefined> = { ...env };
  for (const [nom, valeur] of Object.entries(env)) {
    if (nom.endsWith('_FICHIER') && valeur) lus[nom.slice(0, -'_FICHIER'.length)] = readFileSync(valeur, 'utf8').trim();
  }
  for (const nom of Object.keys(lus)) if (lus[nom] === '') delete lus[nom];
  return lus;
}

const oui = z.enum(['0', '1']).default('0').transform((v) => v === '1');
const liste = z.string().default('').transform((v) => v.split(',').map((x) => x.trim()).filter(Boolean));
const entier = (defaut: number, min: number, max: number) => z.coerce.number().int().min(min).max(max).default(defaut);

const Schema = z.object({
  URL_PUBLIQUE: z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, '')),
  /** Sert à signer les sessions et à chiffrer les mots de passe de messagerie. La perdre, c'est perdre ces derniers. */
  CLE: z.string().min(32, 'au moins 32 caractères'),
  DATABASE_URL: z.string().regex(/^(sqlite|postgres(ql)?):/).default('sqlite:///data/service.db'),
  DONNEES: z.string().default('/data'),
  HOTE: z.string().default('0.0.0.0'),
  PORT: entier(8080, 1, 65535),
  PORT_INTERNE: entier(9090, 1, 65535),

  OIDC_EMETTEUR: z.url().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  OIDC_GROUPES: liste,
  OIDC_GROUPES_ADMIN: liste,

  /** Le moteur de recherche d'exposition (voir docs/radar.md). Sans adresse, « Mes adresses » ne fait que noter. */
  SONDE_URL: z.url().optional(),
  SONDE_CLE: z.string().optional(),
  /** Recherches par personne et par jour. */
  SONDES_PAR_JOUR: entier(10, 1, 200),

  TRANSPORT: z.enum(['boite_personnelle', 'expediteur_unique']).default('boite_personnelle'),
  EXPEDITEUR: z.email().optional(),
  /** Qui tient l'adresse commune : son nom figure dans le mandat, au bas de chaque lettre. */
  MANDATAIRE: z.string().trim().min(2).max(120).optional(),
  SMTP_HOTE: z.string().optional(),
  SMTP_PORT: entier(465, 1, 65535),
  SMTP_UTILISATEUR: z.string().optional(),
  SMTP_MOT_DE_PASSE: z.string().optional(),
  IMAP_HOTE: z.string().optional(),
  IMAP_PORT: entier(993, 1, 65535),

  /** Lettres par personne et par 24 heures, puis pour toute l'installation. */
  PLAFOND: entier(20, 1, 200),
  PLAFOND_GLOBAL: entier(200, 1, 10_000),
  PLANIFICATEUR: z.enum(['0', '1']).default('1').transform((v) => v === '1'),

  /** « smtp:courrier.example.org,imap:courrier.example.org ». Réservé à qui administre. */
  HOTES_INTERNES_AUTORISES: liste,
  /** Le certificat (PEM) lui-même ; CA_PRIVEE_FICHIER pour donner son chemin. */
  CA_PRIVEE: z.string().optional(),

  MCP_ACTIF: oui,
  /** Graine commune avec la passerelle MCP : elle en calcule une clé par personne (docs/agents.md). Au moins 32 caractères. */
  PASSERELLE_GRAINE: z.string().min(32).optional(),
  GUIDE_ALIAS_URL: z.url({ protocol: /^https$/ }).optional(),
}).superRefine((c, ctx) => {
  const souci = (message: string) => ctx.addIssue({ code: 'custom', message });
  const local = ['localhost', '127.0.0.1'].includes(new URL(c.URL_PUBLIQUE).hostname);
  if (!c.URL_PUBLIQUE.startsWith('https://') && !local) souci('URL_PUBLIQUE : https est obligatoire, sauf sur localhost');
  if (c.OIDC_EMETTEUR) {
    if (!c.OIDC_CLIENT_ID || !c.OIDC_CLIENT_SECRET) souci('OIDC_CLIENT_ID et OIDC_CLIENT_SECRET manquent');
    if (!c.OIDC_GROUPES.length) souci('OIDC_GROUPES : dites quels groupes peuvent entrer (« * » pour tous)');
  }
  if (c.TRANSPORT === 'expediteur_unique' && !(c.EXPEDITEUR && c.MANDATAIRE && c.SMTP_HOTE && c.SMTP_UTILISATEUR && c.SMTP_MOT_DE_PASSE)) {
    souci('TRANSPORT=expediteur_unique demande EXPEDITEUR, MANDATAIRE, SMTP_HOTE, SMTP_UTILISATEUR et SMTP_MOT_DE_PASSE');
  }
});

export type Config = z.output<typeof Schema>;
/** Les réglages reconnus : .env.example les liste tous (un test le vérifie). */
export const VARIABLES: readonly string[] = Object.keys(Schema.shape);

export class ConfigInvalide extends Error {}

export function lireConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const lu = Schema.safeParse(secrets(env));
  // Le nom du réglage et le problème, jamais la valeur : elle peut être un secret.
  if (!lu.success) throw new ConfigInvalide(lu.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' : ')).join('\n'));
  return lu.data;
}
