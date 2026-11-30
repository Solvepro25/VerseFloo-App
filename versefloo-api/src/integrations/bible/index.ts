/**
 * API.Bible adapter for licensed translations (https://docs.api.bible). Base URL and key come from
 * config (API_BIBLE_BASE_URL, admin "Bible source" or API_BIBLE_KEY). Text is returned exactly as
 * served with the required copyright notice and FUMS token. We never train or fine-tune on it.
 * The mock adapter returns clearly-marked placeholder strings, never Bible text.
 */
import { env } from '../../config/env.js';
import { fetchJson, ProviderError } from '../../lib/http.js';
import { resolveProvider } from '../provider-config.js';
import { notConfigured, type ProviderHealth } from '../types.js';

export type Passage = { id: string; reference: string; content: string; copyright: string; fumsToken: string | null };
export type RemoteBible = { id: string; abbreviation: string; name: string; language: string; copyright?: string };

export interface BibleApiProvider {
  readonly name: 'api-bible' | 'mock';
  passage(bibleId: string, passageId: string): Promise<Passage>;
  chapter(bibleId: string, chapterId: string): Promise<Passage>;
  bibles(): Promise<RemoteBible[]>;
  books(bibleId: string): Promise<Array<{ id: string; name: string }>>;
  search(bibleId: string, query: string, limit?: number): Promise<Array<{ reference: string; text: string }>>;
  reportFums(tokens: string[], ids: { deviceId: string; sessionId: string; userId?: string }): Promise<void>;
  health(bibleId?: string): Promise<ProviderHealth>;
}

type Env<T> = { data: T; meta?: { fumsToken?: string } };

class ApiBible implements BibleApiProvider {
  readonly name = 'api-bible' as const;
  constructor(private key: string) {}
  private async get<T>(path: string, params: Record<string, string> = {}) {
    const qs = new URLSearchParams(params).toString();
    const { status, body } = await fetchJson<Env<T> & { message?: string }>(`${env().API_BIBLE_BASE_URL}${path}${qs ? `?${qs}` : ''}`, {
      provider: 'api-bible',
      headers: { 'api-key': this.key, Accept: 'application/json' },
      timeoutMs: 8000,
      retries: 1,
    });
    if (status === 401 || status === 403) throw new ProviderError('api-bible', 'API key rejected', status);
    if (status === 404) throw new ProviderError('api-bible', 'Passage not found', 404);
    if (status >= 400) throw new ProviderError('api-bible', body?.message ?? `HTTP ${status}`, status);
    return body;
  }
  private textParams() {
    return {
      'content-type': 'text',
      'include-notes': 'false',
      'include-titles': 'false',
      'include-chapter-numbers': 'false',
      'include-verse-numbers': 'false',
      'include-verse-spans': 'false',
    };
  }
  async passage(bibleId: string, passageId: string): Promise<Passage> {
    const b = await this.get<{ id: string; reference: string; content: string; copyright: string }>(`/bibles/${encodeURIComponent(bibleId)}/passages/${encodeURIComponent(passageId)}`, this.textParams());
    return { id: b.data.id, reference: b.data.reference, content: b.data.content.trim(), copyright: b.data.copyright ?? '', fumsToken: b.meta?.fumsToken ?? null };
  }
  async chapter(bibleId: string, chapterId: string): Promise<Passage> {
    const b = await this.get<{ id: string; reference: string; content: string; copyright: string }>(`/bibles/${encodeURIComponent(bibleId)}/chapters/${encodeURIComponent(chapterId)}`, this.textParams());
    return { id: b.data.id, reference: b.data.reference, content: b.data.content.trim(), copyright: b.data.copyright ?? '', fumsToken: b.meta?.fumsToken ?? null };
  }
  async bibles() {
    const b = await this.get<Array<{ id: string; abbreviation: string; name: string; language: { name: string } }>>('/bibles');
    return b.data.map((x) => ({ id: x.id, abbreviation: x.abbreviation, name: x.name, language: x.language?.name ?? '' }));
  }
  async books(bibleId: string) {
    const b = await this.get<Array<{ id: string; name: string }>>(`/bibles/${encodeURIComponent(bibleId)}/books`);
    return b.data.map((x) => ({ id: x.id, name: x.name }));
  }
  async search(bibleId: string, query: string, limit = 10) {
    const b = await this.get<{ verses?: Array<{ reference: string; text: string }> }>(`/bibles/${encodeURIComponent(bibleId)}/search`, { query, limit: String(limit) });
    return (b.data.verses ?? []).map((v) => ({ reference: v.reference, text: v.text }));
  }
  /** Server-side FUMS reporting (https://docs.api.bible/resources/fair-use). */
  async reportFums(tokens: string[], ids: { deviceId: string; sessionId: string; userId?: string }) {
    if (!tokens.length) return;
    const p = new URLSearchParams();
    for (const t of tokens) p.append('t', t);
    p.set('dId', ids.deviceId);
    p.set('sId', ids.sessionId);
    if (ids.userId) p.set('uId', ids.userId);
    await fetchJson(`https://fums.api.bible/f3?${p}`, { provider: 'api-bible-fums', timeoutMs: 5000, retries: 1 });
  }
  async health(bibleId?: string): Promise<ProviderHealth> {
    const t = performance.now();
    try {
      if (bibleId) await this.passage(bibleId, 'JHN.3.16');
      else await this.get('/bibles', { 'include-full-details': 'false' });
      return { ok: true, state: 'healthy', latencyMs: Math.round(performance.now() - t), detail: 'API.Bible reachable' };
    } catch (e) {
      return { ok: false, state: 'down', latencyMs: null, detail: e instanceof Error ? e.message : 'unreachable' };
    }
  }
}

/** Deterministic mock. Content is a labelled placeholder so mock text can never be mistaken for scripture. */
export class MockBibleApi implements BibleApiProvider {
  readonly name = 'mock' as const;
  async passage(bibleId: string, passageId: string): Promise<Passage> {
    return { id: passageId, reference: passageId, content: `[MOCK PASSAGE ${bibleId} ${passageId}: not scripture]`, copyright: '[MOCK COPYRIGHT]', fumsToken: 'mock-fums' };
  }
  async chapter(bibleId: string, chapterId: string) {
    return this.passage(bibleId, chapterId);
  }
  async bibles() {
    return [{ id: 'mock-bible', abbreviation: 'MOCK', name: 'Mock translation', language: 'English' }];
  }
  async books() {
    return [{ id: 'JHN', name: 'John' }];
  }
  async search() {
    return [];
  }
  async reportFums() {}
  async health(): Promise<ProviderHealth> {
    return { ok: true, state: 'degraded', latencyMs: 0, detail: 'Mock API.Bible (no licensed text)' };
  }
}

let override: BibleApiProvider | null = null;

export async function bibleApi(): Promise<BibleApiProvider> {
  if (override) return override;
  const cfg = await resolveProvider('BIBLE_API');
  if (cfg.provider === 'MOCK') return new MockBibleApi();
  if (!cfg.apiKey) throw new ProviderError('api-bible', 'No API.Bible key configured');
  return new ApiBible(cfg.apiKey);
}

export function setBibleApi(p: BibleApiProvider | null): void {
  override = p;
}

export async function bibleApiHealth(bibleId?: string): Promise<ProviderHealth> {
  try {
    return await (await bibleApi()).health(bibleId);
  } catch (e) {
    return notConfigured(e instanceof Error ? e.message : 'not configured');
  }
}
