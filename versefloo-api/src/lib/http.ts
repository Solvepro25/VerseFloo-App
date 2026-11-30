/** fetch with timeout and bounded retries (for provider adapters). */
export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(`${provider}: ${message}`);
    this.name = 'ProviderError';
  }
}

export type FetchOptions = RequestInit & { timeoutMs?: number; retries?: number; provider: string };

export async function fetchJson<T = unknown>(url: string, opts: FetchOptions): Promise<{ status: number; body: T }> {
  const { timeoutMs = 10_000, retries = 2, provider, ...init } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      const text = await res.text();
      const body = (text ? safeJson(text) : null) as T;
      if (res.status >= 500 || res.status === 429) {
        lastErr = new ProviderError(provider, `HTTP ${res.status}`, res.status, true);
      } else {
        return { status: res.status, body };
      }
    } catch (e) {
      lastErr = e instanceof Error && e.name === 'AbortError' ? new ProviderError(provider, `timed out after ${timeoutMs} ms`, undefined, true) : e;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < retries) await new Promise((r) => setTimeout(r, 250 * 2 ** attempt));
  }
  if (lastErr instanceof ProviderError) throw lastErr;
  throw new ProviderError(provider, lastErr instanceof Error ? lastErr.message : 'request failed', undefined, true);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 500) };
  }
}
