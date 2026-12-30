import SQLite from 'better-sqlite3';
import { Kysely, PostgresDialect, SqliteDialect } from 'kysely';
import { Migrator } from 'kysely/migration';
import pg from 'pg';
import { migrations } from './migrations.js';
import type { Tables } from './schema.js';

export type Base = Kysely<Tables>;

export function ouvrir(url: string, ca?: string): Base {
  if (url.startsWith('sqlite:')) {
    const sqlite = new SQLite(url.slice('sqlite:'.length).replace(/^\/\/(?=\/)/, ''));
    sqlite.pragma('journal_mode = WAL');
    // Une intention d'envoi doit survivre à une coupure de courant.
    sqlite.pragma('synchronous = FULL');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 10000');
    return new Kysely<Tables>({ dialect: new SqliteDialect({ database: sqlite }) });
  }
  // Les entiers longs arrivent en nombres, comme sur SQLite.
  pg.types.setTypeParser(20, Number);
  return new Kysely<Tables>({ dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: url, max: 10, ...(ca ? { ssl: { ca } } : {}) }) }) });
}

export async function migrer(base: Base): Promise<void> {
  const { error } = await new Migrator({ db: base, provider: { getMigrations: async () => migrations } }).migrateToLatest();
  if (error) throw error instanceof Error ? error : new Error('Migration impossible', { cause: error });
}
