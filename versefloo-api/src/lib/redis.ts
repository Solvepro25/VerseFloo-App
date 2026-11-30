/**
 * Redis connections. REDIS_URL=memory:// selects an in-process fake (ioredis-mock) for local
 * development and tests; production refuses to boot with it (see config/env.ts).
 */
import { Redis } from 'ioredis';
import { createRequire } from 'node:module';
import { env } from '../config/env.js';

const require = createRequire(import.meta.url);
const connections: Redis[] = [];
let main: Redis | null = null;

export function isMemoryRedis(): boolean {
  return env().REDIS_URL.startsWith('memory://');
}

/** New connection (needed for pub/sub subscribers and BullMQ). */
export function createRedis(opts: { bullmq?: boolean } = {}): Redis {
  let r: Redis;
  if (isMemoryRedis()) {
    const RedisMock = require('ioredis-mock') as new () => Redis;
    r = new RedisMock();
  } else {
    r = new Redis(env().REDIS_URL, { maxRetriesPerRequest: opts.bullmq ? null : 3, enableReadyCheck: true, lazyConnect: false });
  }
  connections.push(r);
  return r;
}

export function redis(): Redis {
  if (!main) main = createRedis();
  return main;
}

export async function closeRedis(): Promise<void> {
  await Promise.allSettled(connections.map((c) => c.quit()));
  connections.length = 0;
  main = null;
}

/** Acquire a lock (SET NX PX). Returns true if acquired. */
export async function acquireLock(key: string, owner: string, ttlMs: number): Promise<boolean> {
  const res = await redis().set(key, owner, 'PX', ttlMs, 'NX');
  return res === 'OK';
}

/** Extend a lock only if we still own it. */
export async function refreshLock(key: string, owner: string, ttlMs: number): Promise<boolean> {
  const cur = await redis().get(key);
  if (cur !== owner) return false;
  await redis().pexpire(key, ttlMs);
  return true;
}

export async function releaseLock(key: string, owner: string): Promise<void> {
  const cur = await redis().get(key);
  if (cur === owner) await redis().del(key);
}

/** Fixed-window counter. Returns the count after increment. */
export async function hit(key: string, windowSeconds: number): Promise<number> {
  const n = await redis().incr(key);
  if (n === 1) await redis().expire(key, windowSeconds);
  return n;
}

/** Per-IP limit scaled by RATE_LIMIT_SCALE (1 in production). */
export function ipLimit(n: number): number {
  return n * env().RATE_LIMIT_SCALE;
}
