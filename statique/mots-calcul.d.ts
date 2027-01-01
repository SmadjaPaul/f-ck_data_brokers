export interface CompteCsv { nom: string; site: string; mot: string }
export interface LigneMots { n: string; s: string; m: string[] }
export function lireCsv(texte: string): string[][];
export function comptesDe(texte: string): CompteCsv[] | null;
export function domaine(adresse: string): string;
export function faible(mot: string): boolean;
export function sha1(mot: string): Promise<string>;
export function exposes(empreintes: string[], chercher: (prefixe: string) => Promise<string>): Promise<Set<string>>;
export function lignes(comptes: CompteCsv[], chercher: (prefixe: string) => Promise<string>): Promise<LigneMots[]>;
