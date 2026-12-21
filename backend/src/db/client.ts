import { Pool, type PoolConfig } from 'pg';
import { safeLogger } from '../utils/safeLogger.js';

export interface DatabaseClient {
  pool: Pool;
  checkConnection(): Promise<boolean>;
  close(): Promise<void>;
}

export function createDatabaseClient(databaseUrl: string, useSsl: boolean): DatabaseClient {
  const poolConfig: PoolConfig = {
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ...(useSsl ? { ssl: { rejectUnauthorized: true } } : {})
  };

  const pool = new Pool(poolConfig);

  pool.on('error', (err) => {
    safeLogger.error('db.pool.unexpected_error', {
      code: (err as { code?: string }).code ?? 'UNKNOWN'
    });
  });

  return {
    pool,
    async checkConnection(): Promise<boolean> {
      try {
        await pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      await pool.end();
    }
  };
}
