/** Shared provider types. Every external provider implements one interface with a real and a mock adapter. */
export type ProviderHealth = { ok: boolean; state: 'healthy' | 'degraded' | 'down' | 'not-configured'; latencyMs: number | null; detail: string };

export const notConfigured = (detail: string): ProviderHealth => ({ ok: false, state: 'not-configured', latencyMs: null, detail });

export async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const t = performance.now();
  const value = await fn();
  return { value, ms: Math.round(performance.now() - t) };
}
