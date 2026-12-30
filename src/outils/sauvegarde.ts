import { chmodSync, existsSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import SQLite from 'better-sqlite3';
import { Souci } from '../erreurs.js';

/** Le fichier de la base, ou un refus : PostgreSQL a ses propres outils. */
function fichierDe(url: string): string {
  if (!url.startsWith('sqlite:')) throw new Souci('Avec PostgreSQL, utilisez pg_dump et pg_restore : voir docs/installer.md.');
  return url.slice('sqlite:'.length).replace(/^\/\/(?=\/)/, '');
}

/** Copie à chaud : le service peut tourner pendant ce temps. */
export async function sauvegarder(url: string, vers: string): Promise<void> {
  const base = fichierDe(url);
  if (existsSync(vers)) throw new Souci(`${vers} existe déjà : choisissez un autre nom.`);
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
  if (!saine || tables !== 3) throw new Souci('Ce fichier n’est pas une sauvegarde saine de ce service.');
}

/** Refuse si le service tient encore la base. Une base abîmée, elle, se remplace. */
function verifierArret(base: string): void {
  let db: SQLite.Database | undefined;
  try {
    db = new SQLite(base, { fileMustExist: true, timeout: 500 });
    db.pragma('locking_mode = EXCLUSIVE');
    db.exec('BEGIN EXCLUSIVE; COMMIT');
  } catch (e) {
    if (e instanceof SQLite.SqliteError && e.code.startsWith('SQLITE_BUSY')) throw new Souci('La base est ouverte : arrêtez le service avant de restaurer.', 409);
  } finally {
    db?.close();
  }
}

/**
 * Remplace la base par une sauvegarde, service arrêté. Rend le chemin de l'ancienne base, gardée à côté.
 * Le fichier « repere » n'est jamais touché : c'est lui qui montrera au démarrage que la base est plus ancienne que les envois.
 */
export async function restaurer(url: string, depuis: string): Promise<string | null> {
  const base = fichierDe(url);
  if (resolve(depuis) === resolve(base)) throw new Souci('La sauvegarde et la base sont le même fichier.');
  const neuve = `${base}.neuve`;
  let source: SQLite.Database | undefined;
  try {
    source = new SQLite(depuis, { fileMustExist: true });
    verifierCopie(source);
    rmSync(neuve, { force: true });
    await source.backup(neuve);
    chmodSync(neuve, 0o600);
  } catch (e) {
    if (e instanceof SQLite.SqliteError) throw new Souci('Ce fichier n’est pas une sauvegarde saine de ce service.');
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
