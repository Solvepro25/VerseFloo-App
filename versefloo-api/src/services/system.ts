/** System errors and metrics shown in admin "System health". */
import { db } from '../lib/db.js';

export async function recordSystemError(source: string, code: string, message: string): Promise<void> {
  try {
    await db().systemError.upsert({
      where: { source_code: { source, code } },
      create: { source, code, message: message.slice(0, 500) },
      update: { message: message.slice(0, 500), count: { increment: 1 }, lastSeen: new Date(), state: 'OPEN' },
    });
  } catch {
    /* never let error recording throw */
  }
}

export async function recordMetric(name: string, value: number, tags?: Record<string, string>): Promise<void> {
  try {
    await db().systemMetric.create({ data: { name, value, ...(tags ? { tags } : {}) } });
  } catch {
    /* ignore */
  }
}
