import { buildApp } from './app.js';
import { getSafeConfigSummary, loadEnvConfig } from './config/env.js';
import { safeLogger } from './utils/safeLogger.js';

async function start() {
  const env = loadEnvConfig();
  const { app } = await buildApp({
    env,
    seedDefaultKnowledge: env.NODE_ENV !== 'production' && !env.DATABASE_URL,
    seedDemoAccounts: env.NODE_ENV !== 'production' && !env.DATABASE_URL
  });

  await app.listen({ port: env.PORT, host: '0.0.0.0' });

  safeLogger.info('server.started', getSafeConfigSummary(env));

  const shutdown = async (signal: string) => {
    safeLogger.info('server.shutdown', { signal });
    await app.close();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

start().catch((err) => {
  safeLogger.error('server.startup_failed', {
    reason: err instanceof Error ? err.message : 'unknown'
  });
  process.exit(1);
});
