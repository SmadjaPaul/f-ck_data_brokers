/**
 * Le moteur qui cherche ce qui se voit de quelqu'un en ligne (adresse, pseudo, domaine, numéro).
 * Le service ne le connaît que par cette interface : OpenOSINT, SpiderFoot ou un autre se branchent derrière.
 * Le moteur tourne ailleurs, dans un conteneur isolé : il ne voit ni la base ni les autres personnes.
 */
import { z } from 'zod';
import type { SorteIdentifiant } from '../base/schema.js';

export interface Trouvaille { titre: string; lien: string; detail?: string | undefined; source: string }
export interface Moteur {
  nom: string;
  sonder(sorte: SorteIdentifiant, valeur: string): Promise<Trouvaille[]>;
}

const Reponse = z.object({
  traces: z.array(z.object({
    titre: z.string().max(300), lien: z.string().max(1000), detail: z.string().max(600).optional(), source: z.string().max(80),
  })).max(200),
});

/** Parle au moteur en HTTP : POST /sonder {sorte, valeur} avec une clé, réponse {traces:[…]}. */
export function moteurHttp(url: string, cle: string | undefined, nom = 'moteur'): Moteur {
  const base = url.replace(/\/+$/, '');
  return {
    nom,
    async sonder(sorte, valeur) {
      const r = await fetch(`${base}/sonder`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cle ? { authorization: `Bearer ${cle}` } : {}) },
        body: JSON.stringify({ sorte, valeur }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!r.ok) throw new Error(`moteur ${r.status}`);
      return Reponse.parse(await r.json()).traces;
    },
  };
}
