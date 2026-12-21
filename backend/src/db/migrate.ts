import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvConfig } from '../config/env.js';
import { createDatabaseClient } from './client.js';
import { safeLogger } from '../utils/safeLogger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runMigrations(databaseUrl: string, useSsl: boolean): Promise<string[]> {
  const db = createDatabaseClient(databaseUrl, useSsl);
  const applied: string[] = [];

  try {
    await db.pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const migrationsDir = path.join(__dirname, 'migrations');
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const exists = await db.pool.query(
        'SELECT 1 FROM schema_migrations WHERE filename = $1',
        [file]
      );
      if (exists.rowCount && exists.rowCount > 0) {
        continue;
      }

      const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
      await db.pool.query('BEGIN');
      try {
        await db.pool.query(sql);
        await db.pool.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await db.pool.query('COMMIT');
        applied.push(file);
        safeLogger.info('db.migration.applied', { filename: file });
      } catch (err) {
        await db.pool.query('ROLLBACK');
        throw err;
      }
    }

    return applied;
  } finally {
    await db.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const env = loadEnvConfig();
  if (!env.DATABASE_URL) {
    console.error('DATABASE_URL não configurada. Configure em backend/.env antes de migrar.');
    process.exit(1);
  }
  runMigrations(env.DATABASE_URL, env.DATABASE_SSL)
    .then((applied) => {
      console.log(
        applied.length > 0
          ? `Migrações aplicadas: ${applied.join(', ')}`
          : 'Banco já está atualizado.'
      );
    })
    .catch((err) => {
      console.error('Erro ao executar migrações:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
