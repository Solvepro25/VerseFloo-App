/** API process entry point. */
import { env } from './config/env.js';
import { flushErrors, initErrorReporting } from './integrations/errors/index.js';
import { closeDb } from './lib/db.js';
import { closeRedis, isMemoryRedis } from './lib/redis.js';
import { buildApp } from './app.js';
import { MAINTENANCE_SCHEDULE } from './jobs/processors.js';
import { processorFor } from './jobs/queue.js';
import { sessions } from './live/session.js';

async function main() {
  const e = env(); // validates and refuses unsafe production config
  initErrorReporting('api');
  const app = await buildApp();
  await app.listen({ port: e.PORT, host: e.HOST });

  // development with REDIS_URL=memory://: run maintenance jobs in-process (no worker needed)
  const timers: NodeJS.Timeout[] = [];
  if (isMemoryRedis() && e.NODE_ENV === 'development') {
    for (const job of MAINTENANCE_SCHEDULE) {
      timers.push(setInterval(() => void processorFor(job.name)?.({}).catch((err: unknown) => app.log.warn({ job: job.name, err: String(err) }, 'inline job failed')), job.every));
    }
    app.log.warn('REDIS_URL=memory:// — in-process jobs and pub/sub (development only)');
  }

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    timers.forEach(clearInterval);
    await Promise.allSettled([...sessions.values()].map((s) => s.end('server-shutdown')));
    await app.close();
    await Promise.allSettled([closeDb(), closeRedis(), flushErrors()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
