/**
 * Worker process: BullMQ workers for tasks and maintenance, repeatable schedules, dead-letter queue.
 * Retries use exponential backoff; jobs that exhaust their attempts go to the dead-letter queue and
 * are recorded as system errors (visible in admin System health).
 */
import { Worker, type Job } from 'bullmq';
import { env } from './config/env.js';
import { flushErrors, initErrorReporting, reportError } from './integrations/errors/index.js';
import { closeDb } from './lib/db.js';
import { closeRedis, createRedis, isMemoryRedis } from './lib/redis.js';
import { MAINTENANCE_SCHEDULE } from './jobs/processors.js';
import { processorFor, queues, QUEUE_MAINTENANCE, QUEUE_TASKS, type JobName } from './jobs/queue.js';
import { recordSystemError } from './services/system.js';

async function main() {
  const e = env();
  if (isMemoryRedis()) throw new Error('The worker needs a real Redis (REDIS_URL=redis://…). With memory:// the API runs jobs in-process.');
  initErrorReporting('worker');
  const { maintenance, dead } = queues();

  for (const job of MAINTENANCE_SCHEDULE) {
    await maintenance.upsertJobScheduler(`schedule:${job.name}`, { every: job.every }, { name: job.name, data: {} });
  }

  const run = async (job: Job) => {
    const p = processorFor(job.name as JobName);
    if (!p) throw new Error(`No processor for ${job.name}`);
    return p(job.data as Record<string, unknown>);
  };

  const workers = [
    new Worker(QUEUE_TASKS, run, { connection: createRedis({ bullmq: true }), concurrency: 4 }),
    new Worker(QUEUE_MAINTENANCE, run, { connection: createRedis({ bullmq: true }), concurrency: 1 }),
  ];
  for (const w of workers) {
    w.on('failed', async (job, err) => {
      if (!job) return;
      reportError(err, { job: job.name });
      const final = job.attemptsMade >= (job.opts.attempts ?? 1);
      if (final) {
        await dead.add(job.name, { original: job.data, error: err.message, failedAt: new Date().toISOString(), queue: job.queueName });
        await recordSystemError('jobs', job.name, err.message);
      }
    });
  }
  console.error(`VerseFloo worker started (${e.NODE_ENV})`);

  const shutdown = async () => {
    await Promise.allSettled(workers.map((w) => w.close()));
    await Promise.allSettled([closeDb(), closeRedis(), flushErrors()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
