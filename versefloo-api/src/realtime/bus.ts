/**
 * Pub/sub between API instances: audience screens, forced logouts and live-session control.
 * Redis pub/sub in real deployments; an in-process emitter when REDIS_URL=memory:// (dev/test).
 */
import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import type { PresentationState } from '../domain/presentation.js';
import { createRedis, isMemoryRedis, redis } from '../lib/redis.js';

type Handler = (msg: unknown) => void;
const local = new EventEmitter();
local.setMaxListeners(0);
let sub: Redis | null = null;
const handlers = new Map<string, Set<Handler>>();

export const channels = {
  audience: (userId: string) => `vf:audience:${userId}`,
  control: (userId: string) => `vf:control:${userId}`,
  /** Live-session events for every attached client of a church (OBS and joined consoles). */
  live: (userId: string) => `vf:live:events:${userId}`,
  /** Commands and relayed audio for the process that owns a session. */
  liveIn: (sessionId: string) => `vf:live:in:${sessionId}`,
  /** Command results for one API process. */
  liveReply: (processId: string) => `vf:live:reply:${processId}`,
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

/* ───────────── shared presentation state ───────────── */

/** Renewed by the owner every 15 s. If the owner dies it expires, so clients never see old content as current. */
const STATE_TTL_SECONDS = 60;
const stateKey = (userId: string) => `vf:live:state:${userId}`;

export async function savePresentationState(userId: string, state: PresentationState): Promise<void> {
  await redis().set(stateKey(userId), JSON.stringify(state), 'EX', STATE_TTL_SECONDS);
}

/** The church's current live session, or null when nothing is live. */
export async function getPresentationState(userId: string): Promise<PresentationState | null> {
  const raw = await redis().get(stateKey(userId));
  return raw ? (JSON.parse(raw) as PresentationState) : null;
}

/** Remove a finished session's state, unless a newer session has already replaced it. */
export async function clearPresentationState(userId: string, sessionId: string): Promise<void> {
  if ((await getPresentationState(userId))?.sessionId === sessionId) await redis().del(stateKey(userId));
}

/**
 * Version for a new session: always above the church's previous one. It is based on the time, so
 * it keeps rising even if Redis loses its data. Call it only while holding the session lock.
 */
export async function nextSessionVersion(userId: string): Promise<number> {
  const key = `vf:live:version:${userId}`;
  const version = Math.max(Date.now(), Number((await redis().get(key)) ?? 0) + 1);
  await redis().set(key, String(version));
  return version;
}
