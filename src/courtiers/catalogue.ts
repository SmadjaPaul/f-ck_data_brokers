import type { Catalogue, Courtier } from '../coeur/types.js';
import adressesBrutes from './donnees/adresses.json' with { type: 'json' };
import fichesBrutes from './donnees/fiches.json' with { type: 'json' };
import importes from './donnees/importes.json' with { type: 'json' };
import propres from './donnees/propres.json' with { type: 'json' };
import sanctionsBrutes from './donnees/sanctions.json' with { type: 'json' };
import { OBSTACLES, type Obstacle } from './obstacles.js';
import { fichierAdresses, fichierCourtiers, fichierFiches, fichierSanctions } from './schema.js';

// Lus et vérifiés une fois, au chargement : un fichier abîmé arrête le service au démarrage.
const nos = fichierCourtiers.parse(propres).courtiers;
const autres = fichierCourtiers.parse(importes).courtiers;
const fiches = fichierFiches.parse(fichesBrutes).fiches;
const sanctions = fichierSanctions.parse(sanctionsBrutes).sanctions;
const adresses = fichierAdresses.parse(adressesBrutes).adresses;

const tous: readonly Courtier[] = [...nos, ...autres].sort((a, b) => a.nom.localeCompare(b.nom, 'fr') || a.id.localeCompare(b.id));
const parId = new Map(tous.map((c) => [c.id, c]));
if (parId.size !== tous.length) throw new Error('Deux sociétés portent le même identifiant.');

export const catalogue: Catalogue = {
  trouver: (id) => parId.get(id),
  pour: (pays) => tous.filter((c) => c.pays.some((p) => p === pays)),
};

/** L'entrée de l'un de ces domaines, ou d'un de leurs parents. */
function duDomaine<T>(liste: readonly T[], domaines: (t: T) => readonly string[], siens: readonly string[]): T[] {
  return liste.filter((t) => domaines(t).some((d) => siens.some((s) => s === d || s.endsWith('.' + d))));
}

export interface Fiche {
  demarche: string[];
  obstacles: (Obstacle & { cle: string })[];
  remarque: string;
  sources: { url: string; genre: string; lu_le: string }[];
  sanctions: { autorite: string; date: string; motif: string; source: string }[];
  adressePostale?: { nom: string; lignes: string[]; source: string };
}

/** Comment s'y prendre avec cette société, ou null si on n'en sait rien de plus que son contact. */
export function fiche(id: string): Fiche | null {
  const courtier = parId.get(id);
  if (!courtier) return null;
  // Le site d'abord : l'adresse de contact est parfois celle d'un groupe ou d'un prestataire.
  const siens = [...new Set([new URL(courtier.site).hostname.replace(/^www\./, ''), ...courtier.domaines])];
  const trouvee = duDomaine(fiches, (f) => f.domaines, siens)[0];
  const punie = duDomaine(sanctions, (s) => s.domaines, siens);
  const adresse = duDomaine(adresses, (a) => [a.domaine], siens)[0];
  if (!trouvee && !punie.length && !adresse) return null;
  return {
    demarche: trouvee?.demarche ?? [],
    obstacles: (trouvee?.obstacles ?? []).map((cle) => ({ cle, ...OBSTACLES[cle] })),
    remarque: trouvee?.remarque ?? '',
    sources: trouvee?.sources ?? [],
    sanctions: punie.map(({ autorite, date, motif, source }) => ({ autorite, date, motif, source })),
    ...(adresse ? { adressePostale: { nom: adresse.nom, lignes: adresse.lignes, source: adresse.source } } : {}),
  };
}

/** Par où commencer en France : nos sociétés vérifiées à la main, puis celles qu'une autorité a déjà sanctionnées. */
export const RACCOURCIS: readonly string[] = [...new Set([
  ...nos.filter((c) => c.pays.includes('FR')),
  ...tous.filter((c) => c.pays.includes('FR') && duDomaine(sanctions, (s) => s.domaines, c.domaines).length),
].map((c) => c.id))];
