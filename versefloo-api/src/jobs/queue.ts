/**
 * Job queue. BullMQ (retries with exponential backoff, idempotent job IDs, dead-letter on final
 * failure) when Redis is real; inline execution when REDIS_URL=memory:// (dev/test only).
 */
import { Queue, type JobsOptions } from 'bullmq';
import { createRedis, isMemoryRedis } from '../lib/redis.js';

export type TaskName =
  | 'emergency-switch'
  | 'data-export'
  | 'data-deletion'
  | 'bible-import'
  | 'language-evaluation'
  | 'receipt-pdf'
  | 'send-email';

export type MaintenanceName =
  | 'trial-expiry'
  | 'renewal-reminders'
  | 'renewals'
  | 'grace-expiry'
  | 'usage-reset'
  | 'paystack-reconciliation'
  | 'health-checks'
  | 'bible-cache-refresh'
  | 'otp-session-cleanup'
  | 'export-cleanup'
  | 'obs-cleanup';

export type JobName = TaskName | MaintenanceName;
export type Processor = (data: Record<string, unknown>) => Promise<unknown>;

export const QUEUE_TASKS = 'versefloo-tasks';
export const QUEUE_MAINTENANCE = 'versefloo-maintenance';
export const QUEUE_DEAD = 'versefloo-dead-letter';

const processors = new Map<JobName, Processor>();
export function registerProcessor(name: JobName, p: Processor): void {
  processors.set(name, p);
}
export function processorFor(name: JobName): Processor | undefined {
  return processors.get(name);
}

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { count: 2000, age: 7 * 86400 },
  removeOnFail: false,
};

let tasks: Queue | null = null;
let maintenance: Queue | null = null;
let dead: Queue | null = null;

export function queues() {
  if (!tasks) {
    const connection = createRedis({ bullmq: true });
    tasks = new Queue(QUEUE_TASKS, { connection, defaultJobOptions: DEFAULT_JOB_OPTIONS });
    maintenance = new Queue(QUEUE_MAINTENANCE, { connection, defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, attempts: 3 } });
    dead = new Queue(QUEUE_DEAD, { connection });
  }
  return { tasks: tasks!, maintenance: maintenance!, dead: dead! };
}

/** Inline mode: pending delayed jobs (dev/test). */
const inlineTimers = new Map<string, NodeJS.Timeout>();
export const inlineLog: Array<{ name: JobName; data: Record<string, unknown>; at: string; ok: boolean; error?: string }> = [];

export async function enqueue(name: TaskName, data: Record<string, unknown>, opts: { delayMs?: number; jobId?: string } = {}): Promise<void> {
  if (isMemoryRedis()) {
    const run = async () => {
      const p = processors.get(name);
      if (!p) return;
      try {
        await p(data);
        inlineLog.push({ name, data, at: new Date().toISOString(), ok: true });
      } catch (e) {
        inlineLog.push({ name, data, at: new Date().toISOString(), ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    };
    if (opts.delayMs && opts.delayMs > 0) {
      const t = setTimeout(() => void run(), Math.min(opts.delayMs, 2 ** 31 - 1));
      t.unref();
      if (opts.jobId) inlineTimers.set(opts.jobId, t);
    } else {
      setImmediate(() => void run());
    }
    return;
  }
  await queues().tasks.add(name, data, { ...(opts.delayMs ? { delay: opts.delayMs } : {}), ...(opts.jobId ? { jobId: opts.jobId } : {}) });
}

/** Cancel a delayed job (e.g. an emergency switch that was cancelled). */
export async function cancelJob(jobId: string): Promise<void> {
  if (isMemoryRedis()) {
    const t = inlineTimers.get(jobId);
    if (t) clearTimeout(t);
    inlineTimers.delete(jobId);
    return;
  }
  const job = await queues().tasks.getJob(jobId);
  if (job) await job.remove().catch(() => undefined);
}

export async function queueCounts() {
  if (isMemoryRedis()) {
    return { mode: 'inline', tasks: { completed: inlineLog.filter((l) => l.ok).length, failed: inlineLog.filter((l) => !l.ok).length }, maintenance: {}, deadLetter: 0 };
  }
  const q = queues();
  const [t, m, d] = await Promise.all([
    q.tasks.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed'),
    q.maintenance.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed'),
    q.dead.getJobCounts('waiting'),
  ]);
  return { mode: 'bullmq', tasks: t, maintenance: m, deadLetter: d.waiting ?? 0 };
}
