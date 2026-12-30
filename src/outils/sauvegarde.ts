import { chmodSync, existsSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import SQLite from 'better-sqlite3';
import { Souci } from '../erreurs.js';

/** Le fichier de la base, ou un refus : PostgreSQL a ses propres outils. */
function fichierDe(url: string): string {
  if (!url.startsWith('sqlite:')) throw new Souci('postgres');
  return url.slice('sqlite:'.length).replace(/^\/\/(?=\/)/, '');
}

/** Copie à chaud : le service peut tourner pendant ce temps. */
export async function sauvegarder(url: string, vers: string): Promise<void> {
  const base = fichierDe(url);
  if (existsSync(vers)) throw new Souci('existeDeja', 400, vers);
  const db = new SQLite(base, { fileMustExist: true });
  try {
    await db.backup(vers);
    chmodSync(vers, 0o600);
  } finally {
    db.close();
  }
}

function verifierCopie(db: SQLite.Database): void {
  const saine = db.pragma('integrity_check', { simple: true }) === 'ok';
  const tables = db.prepare("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('comptes', 'globaux', 'kysely_migration')").pluck().get();
  if (!saine || tables !== 3) throw new Souci('sauvegardeAbimee');
}

function demanderRevue(chemin: string): void {
  const db = new SQLite(chemin, { fileMustExist: true });
  try {
    db.exec(`INSERT INTO reglages (compte_id, cle, valeur) SELECT DISTINCT compte_id, 'revue', 'true' FROM lettres WHERE etat IN ('a_confirmer', 'confirmee', 'en_cours', 'a_verifier')
      ON CONFLICT (compte_id, cle) DO UPDATE SET valeur = 'true'`);
  } finally {
    db.close();
  }
}

/** Refuse si le service tient encore la base. Une base abîmée, elle, se remplace. */
function verifierArret(base: string): void {
  let db: SQLite.Database | undefined;
  try {
    db = new SQLite(base, { fileMustExist: true, timeout: 500 });
    db.pragma('locking_mode = EXCLUSIVE');
    db.exec('BEGIN EXCLUSIVE; COMMIT');
  } catch (e) {
    if (e instanceof SQLite.SqliteError && e.code.startsWith('SQLITE_BUSY')) throw new Souci('baseOuverte', 409);
  } finally {
    db?.close();
  }
}

/**
 * Remplace la base par une sauvegarde, service arrêté. Rend le chemin de l'ancienne base, gardée à côté.
 * Le fichier « repere » n'est jamais touché : c'est lui qui montrera au démarrage que la base est plus ancienne que les envois.
 * Il ne sait rien sur une machine neuve : qui a une lettre pas encore partie dans la copie doit donc toujours la relire.
 */
export async function restaurer(url: string, depuis: string): Promise<string | null> {
  const base = fichierDe(url);
  if (resolve(depuis) === resolve(base)) throw new Souci('memeFichier');
  const neuve = `${base}.neuve`;
  let source: SQLite.Database | undefined;
  try {
    source = new SQLite(depuis, { fileMustExist: true });
    verifierCopie(source);
    rmSync(neuve, { force: true });
    await source.backup(neuve);
    chmodSync(neuve, 0o600);
    demanderRevue(neuve);
  } catch (e) {
    if (e instanceof SQLite.SqliteError) throw new Souci('sauvegardeAbimee');
    throw e;
  } finally {
    source?.close();
  }

  let avant: string | null = null;
  if (existsSync(base)) {
    verifierArret(base);
    avant = `${base}.avant`;
    // Les journaux suivent leur base : laissés là, ils seraient rejoués sur la neuve.
    for (const suffixe of ['', '-wal', '-shm']) {
      rmSync(avant + suffixe, { force: true });
      if (existsSync(base + suffixe)) renameSync(base + suffixe, avant + suffixe);
    }
  }
  for (const suffixe of ['-wal', '-shm']) rmSync(base + suffixe, { force: true });
  renameSync(neuve, base);
  return avant;
}
