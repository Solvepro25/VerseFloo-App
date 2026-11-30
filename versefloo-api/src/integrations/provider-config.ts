/**
 * ProviderConfigService: provider selection, model IDs, encrypted keys (AES-256-GCM), thresholds and
 * health. Environment values are bootstrap defaults; admin changes are stored in ProviderConfig and
 * override them. Secrets are never returned to any client. The in-process cache is invalidated on
 * update (and across instances via Redis pub/sub).
 */
import { env } from '../config/env.js';
import { decrypt, encrypt, last4 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { createRedis, redis } from '../lib/redis.js';

export type Slot = 'SPEECH_PRIMARY' | 'SPEECH_FALLBACK' | 'REASONING' | 'BIBLE_API';
export const SLOTS: Slot[] = ['SPEECH_PRIMARY', 'SPEECH_FALLBACK', 'REASONING', 'BIBLE_API'];

export type ResolvedProvider = {
  slot: Slot;
  provider: string; // GEMINI | DEEPGRAM | ANTHROPIC | API_BIBLE | MOCK | NONE
  modelId: string;
  enabled: boolean;
  apiKey: string; // server-side only
  keySource: 'admin' | 'env' | 'none';
  keyLast4: string | null;
};

const CHANNEL = 'versefloo:provider-config';
let cache: Map<Slot, ResolvedProvider> | null = null;
let subscribed = false;

function envDefaults(slot: Slot): { provider: string; modelId: string; apiKey: string } {
  const e = env();
  const forStt = (p: string) =>
    p === 'GEMINI'
      ? { provider: p, modelId: e.GEMINI_TRANSCRIBE_MODEL, apiKey: e.GEMINI_API_KEY }
      : p === 'DEEPGRAM'
        ? { provider: p, modelId: e.DEEPGRAM_MODEL_ID, apiKey: e.DEEPGRAM_API_KEY }
        : { provider: p, modelId: '', apiKey: '' };
  switch (slot) {
    case 'SPEECH_PRIMARY':
      return forStt(e.STT_PRIMARY_PROVIDER);
    case 'SPEECH_FALLBACK':
      return forStt(e.STT_FALLBACK_PROVIDER);
    case 'REASONING':
      return e.LLM_PROVIDER === 'ANTHROPIC' ? { provider: 'ANTHROPIC', modelId: e.ANTHROPIC_MODEL_ID, apiKey: e.ANTHROPIC_API_KEY } : { provider: 'MOCK', modelId: '', apiKey: '' };
    case 'BIBLE_API':
      return { provider: e.API_BIBLE_MODE === 'live' ? 'API_BIBLE' : 'MOCK', modelId: '', apiKey: e.API_BIBLE_KEY };
  }
}

function envForProvider(provider: string): { apiKey: string; modelId: string } {
  const e = env();
  switch (provider) {
    case 'GEMINI':
      return { apiKey: e.GEMINI_API_KEY, modelId: e.GEMINI_TRANSCRIBE_MODEL };
    case 'DEEPGRAM':
      return { apiKey: e.DEEPGRAM_API_KEY, modelId: e.DEEPGRAM_MODEL_ID };
    case 'ANTHROPIC':
      return { apiKey: e.ANTHROPIC_API_KEY, modelId: e.ANTHROPIC_MODEL_ID };
    case 'API_BIBLE':
      return { apiKey: e.API_BIBLE_KEY, modelId: '' };
    default:
      return { apiKey: '', modelId: '' };
  }
}

async function load(): Promise<Map<Slot, ResolvedProvider>> {
  const rows = await db().providerConfig.findMany();
  const m = new Map<Slot, ResolvedProvider>();
  for (const slot of SLOTS) {
    const d = envDefaults(slot);
    const row = rows.find((r) => r.slot === slot);
    const provider = row?.provider ?? d.provider;
    // an admin key only applies to the provider it was saved for
    const adminKey = row?.secretEnc && row.provider === provider ? decrypt(row.secretEnc) : '';
    const envFor = envForProvider(provider);
    const apiKey = adminKey || envFor.apiKey;
    m.set(slot, {
      slot,
      provider,
      modelId: row?.modelId || envFor.modelId || d.modelId,
      enabled: row?.enabled ?? true,
      apiKey,
      keySource: adminKey ? 'admin' : apiKey ? 'env' : 'none',
      keyLast4: apiKey ? last4(apiKey) : null,
    });
  }
  return m;
}

function ensureSubscribed() {
  if (subscribed) return;
  subscribed = true;
  try {
    const sub = createRedis();
    void sub.subscribe(CHANNEL);
    sub.on('message', () => {
      cache = null;
    });
  } catch {
    // no redis (unit tests): cache is per-process only
  }
}

export async function resolveProvider(slot: Slot): Promise<ResolvedProvider> {
  ensureSubscribed();
  if (!cache) cache = await load();
  return cache.get(slot)!;
}

export async function invalidateProviderCache(): Promise<void> {
  cache = null;
  try {
    await redis().publish(CHANNEL, 'invalidate');
  } catch {
    /* ignore */
  }
}

export async function saveProvider(slot: Slot, input: { provider: string; modelId: string; enabled: boolean }, adminId: string) {
  await db().providerConfig.upsert({
    where: { slot },
    create: { slot, provider: input.provider, modelId: input.modelId, enabled: input.enabled, updatedById: adminId },
    update: { provider: input.provider, modelId: input.modelId, enabled: input.enabled, updatedById: adminId },
  });
  await invalidateProviderCache();
}

export async function replaceKey(slot: Slot, key: string, adminId: string) {
  const current = await resolveProvider(slot);
  await db().providerConfig.upsert({
    where: { slot },
    create: { slot, provider: current.provider, modelId: current.modelId, secretEnc: encrypt(key), secretLast4: last4(key), updatedById: adminId },
    update: { secretEnc: encrypt(key), secretLast4: last4(key), updatedById: adminId },
  });
  await invalidateProviderCache();
}

export async function recordHealth(slot: Slot, state: string, latencyMs: number | null, error: string | null) {
  const current = await resolveProvider(slot);
  await db().providerConfig.upsert({
    where: { slot },
    create: { slot, provider: current.provider, modelId: current.modelId, health: state, lastCheckedAt: new Date(), lastLatencyMs: latencyMs, lastError: error },
    update: { health: state, lastCheckedAt: new Date(), lastLatencyMs: latencyMs, lastError: error },
  });
}

export async function thresholds() {
  return db().aiThresholds.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
}
