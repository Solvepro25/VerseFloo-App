/**
 * Pub/sub between API instances: audience screens, forced logouts and live-session control.
 * Redis pub/sub in real deployments; an in-process emitter when REDIS_URL=memory:// (dev/test).
 */
import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import { createRedis, isMemoryRedis, redis } from '../lib/redis.js';

type Handler = (msg: unknown) => void;
const local = new EventEmitter();
local.setMaxListeners(0);
let sub: Redis | null = null;
const handlers = new Map<string, Set<Handler>>();

export const channels = {
  audience: (userId: string) => `vf:audience:${userId}`,
  control: (userId: string) => `vf:control:${userId}`,
};

export async function publish(channel: string, msg: unknown): Promise<void> {
  if (isMemoryRedis()) {
    local.emit(channel, msg);
    return;
  }
  await redis().publish(channel, JSON.stringify(msg));
}

export async function subscribe(channel: string, h: Handler): Promise<() => Promise<void>> {
  if (isMemoryRedis()) {
    local.on(channel, h);
    return async () => {
      local.off(channel, h);
    };
  }
  if (!sub) {
    sub = createRedis();
    sub.on('message', (ch: string, raw: string) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      for (const fn of handlers.get(ch) ?? []) fn(parsed);
    });
  }
  let set = handlers.get(channel);
  if (!set) {
    set = new Set();
    handlers.set(channel, set);
    await sub.subscribe(channel);
  }
  set.add(h);
  return async () => {
    set!.delete(h);
    if (set!.size === 0) {
      handlers.delete(channel);
      await sub?.unsubscribe(channel);
    }
  };
}

/** Last thing shown on a church's audience screen (for screens that connect mid-service). */
export async function setAudienceState(userId: string, msg: unknown): Promise<void> {
  await redis().set(`vf:audience:last:${userId}`, JSON.stringify(msg), 'EX', 12 * 3600);
}

export async function getAudienceState(userId: string): Promise<unknown | null> {
  const raw = await redis().get(`vf:audience:last:${userId}`);
  return raw ? (JSON.parse(raw) as unknown) : null;
}
