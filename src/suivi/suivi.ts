import type { Base } from '../base/ouvrir.js';
import type { Acteur } from '../coeur/espace.js';
import type { Horloge } from '../horloge.js';
import { Fils } from './fils.js';
import { Gestes } from './gestes.js';
import { Radar } from './radar.js';
import { Sondes } from './sondes.js';

/** Radar, prévention et fils d'UNE personne. Le web et les agents passent ici. */
export class Suivi {
  readonly radar: Radar;
  readonly gestes: Gestes;
  readonly fils: Fils;
  readonly sondes: Sondes;
  constructor(base: Base, readonly compteId: string, acteur: Acteur, horloge: Horloge, parJour = 10) {
    this.radar = new Radar(base, compteId, acteur, horloge);
    this.gestes = new Gestes(base, compteId, acteur, horloge);
    this.fils = new Fils(base, compteId, acteur, horloge);
    this.sondes = new Sondes(base, compteId, acteur, horloge, this.radar, parJour);
  }
}
