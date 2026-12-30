/** Là où une demande coince, et la parade : les textes sont dans les catalogues de `langues`. */
import { fr } from '../langues/fr/index.js';
import type { OBSTACLES_CLES } from './schema.js';

export interface Obstacle { nom: string; parade: string; loi?: string }
export const OBSTACLES: Record<(typeof OBSTACLES_CLES)[number], Obstacle> = fr.fantomes.obstacles;
