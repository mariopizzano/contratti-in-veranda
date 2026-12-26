import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoolLike, Queryable, StoreLogger } from './types.js';

/** Cartella delle migrazioni SQL: `apps/server/migrations` (relativa a questo file). */
export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

export interface MigrationFile {
  name: string;
  sql: string;
}

/** Legge i file `.sql` della cartella migrazioni in ordine alfabetico (001_, 002_, ...). */
export function loadMigrations(dir: string = DEFAULT_MIGRATIONS_DIR): MigrationFile[] {
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
  return entries.map((name) => ({ name, sql: fs.readFileSync(path.join(dir, name), 'utf8') }));
}

/**
 * Esegue tutte le migrazioni (idempotenti) in transazioni separate.
 * Ogni migrazione viene eseguita a ogni avvio: il SQL usa `IF NOT EXISTS`.
 */
export async function runMigrations(
  pool: PoolLike,
  options: { dir?: string; migrations?: MigrationFile[]; log?: StoreLogger } = {},
): Promise<string[]> {
  const migrations = options.migrations ?? loadMigrations(options.dir ?? DEFAULT_MIGRATIONS_DIR);
  const applied: string[] = [];

  for (const migration of migrations) {
    if (!migration.sql.trim()) continue;
    const client = typeof pool.connect === 'function' ? await pool.connect() : null;
    const db: Queryable = client ?? pool;
    let failed = false;
    try {
      await db.query('BEGIN');
      await db.query(migration.sql);
      await db.query('COMMIT');
      applied.push(migration.name);
      options.log?.debug?.({ migration: migration.name }, 'Migrazione account applicata');
    } catch (err) {
      failed = true;
      try {
        await db.query('ROLLBACK');
      } catch {
        // ignora: la transazione potrebbe essere già stata annullata dalla connessione
      }
      throw err;
    } finally {
      client?.release(failed ? true : undefined);
    }
  }

  return applied;
}

/* -------------------------------------------------------------------------- */
/*                         Esecuzione da riga di comando                      */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('DATABASE_URL non configurato: migrazioni account non eseguite.');
    process.exitCode = 1;
    return;
  }
  const { createPgPool } = await import('./store.js');
  const pool = createPgPool(databaseUrl);
  try {
    const applied = await runMigrations(pool, { log: console });
    console.log(`Migrazioni account applicate: ${applied.length > 0 ? applied.join(', ') : 'nessuna'}`);
  } finally {
    await pool.end();
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const modulePath = path.resolve(fileURLToPath(import.meta.url));
if (invokedPath && invokedPath === modulePath) {
  main().catch((err: unknown) => {
    console.error('Migrazione account fallita:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
