/**
 * ReasoningProvider: Anthropic Claude (official SDK) extracts candidate scripture references from
 * ambiguous or paraphrased speech. It returns references only (Zod-validated JSON); Claude never
 * authors the text that is displayed: verse text always comes from a verified translation.
 * Model ID is configuration (ANTHROPIC_MODEL_ID or admin "AI providers").
 */
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { resolveProvider } from '../provider-config.js';

export const ReasoningOutput = z.object({
  candidates: z
    .array(
      z.object({
        reference: z.string().min(3).max(40),
        confidence: z.number().min(0).max(1),
        evidence: z.string().max(160),
      }),
    )
    .max(5),
  song: z.object({ title: z.string().max(160), confidence: z.number().min(0).max(1) }).nullable(),
});
export type ReasoningOutput = z.infer<typeof ReasoningOutput>;

export type ReasoningInput = { text: string; language: string; recentReferences: string[]; songTitles: string[] };

export interface ReasoningProvider {
  readonly name: string;
  extract(input: ReasoningInput): Promise<ReasoningOutput>;
  health(): Promise<{ ok: boolean; ms: number | null; detail: string }>;
}

const SYSTEM = `You help a church presentation system decide which Bible passage or song is being referred to in live speech.
Return candidate references only, never verse text. Use standard English book names and the format "Book chapter:verse" or "Book chapter:verse-verse" (e.g. "John 3:16", "Psalm 23:1-3").
Only propose a reference when the speech quotes, paraphrases or clearly alludes to it. Give a calibrated confidence (0 to 1) and a short evidence phrase (at most 12 words, paraphrased).
If a song from the provided list is clearly being sung, return its exact title; otherwise null. If nothing applies, return an empty candidates list.`;

const JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['candidates', 'song'],
  properties: {
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['reference', 'confidence', 'evidence'],
        properties: { reference: { type: 'string' }, confidence: { type: 'number' }, evidence: { type: 'string' } },
      },
    },
    song: {
      anyOf: [
        { type: 'null' },
        { type: 'object', additionalProperties: false, required: ['title', 'confidence'], properties: { title: { type: 'string' }, confidence: { type: 'number' } } },
      ],
    },
  },
} as const;

class ClaudeReasoning implements ReasoningProvider {
  readonly name = 'ANTHROPIC';
  private client: Anthropic;
  constructor(
    apiKey: string,
    private model: string,
  ) {
    // bounded latency: the console needs an answer within a few seconds or not at all
    this.client = new Anthropic({ apiKey, timeout: 8_000, maxRetries: 1 });
  }
  async extract(input: ReasoningInput): Promise<ReasoningOutput> {
    const user = JSON.stringify({
      language: input.language,
      speech: input.text.slice(0, 1500),
      recent_references: input.recentReferences.slice(-5),
      songs_in_set: input.songTitles.slice(0, 50),
    });
    const params = {
      model: this.model,
      max_tokens: 1024,
      system: SYSTEM,
      messages: [{ role: 'user' as const, content: user }],
      output_config: { effort: 'low' as const, format: { type: 'json_schema' as const, schema: JSON_SCHEMA } },
    };
    const res = env().ANTHROPIC_SERVER_FALLBACK
      ? await this.client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as never)
      : await this.client.messages.create(params as never);
    const message = res as unknown as { stop_reason: string | null; content: Array<{ type: string; text?: string }> };
    if (message.stop_reason === 'refusal') return { candidates: [], song: null };
    const text = message.content.find((b) => b.type === 'text')?.text ?? '';
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('Reasoning provider returned malformed JSON');
    }
    const parsed = ReasoningOutput.safeParse(json);
    if (!parsed.success) throw new Error('Reasoning provider output failed validation');
    return parsed.data;
  }
  async health() {
    const t = performance.now();
    try {
      await this.extract({ text: 'For God so loved the world', language: 'English', recentReferences: [], songTitles: [] });
      return { ok: true, ms: Math.round(performance.now() - t), detail: `Claude (${this.model}) responded` };
    } catch (e) {
      return { ok: false, ms: null, detail: e instanceof Error ? e.message : 'failed' };
    }
  }
}

/** Deterministic mock: recognises a fixed set of well-known phrases (tests and development only). */
export class MockReasoning implements ReasoningProvider {
  readonly name = 'MOCK';
  static readonly PHRASES: Array<[RegExp, string]> = [
    [/god so loved the world/i, 'John 3:16'],
    [/the lord is my shepherd/i, 'Psalm 23:1'],
    [/all things work together for good/i, 'Romans 8:28'],
    [/in the beginning god created/i, 'Genesis 1:1'],
  ];
  async extract(input: ReasoningInput): Promise<ReasoningOutput> {
    const candidates = MockReasoning.PHRASES.filter(([re]) => re.test(input.text)).map(([, reference]) => ({ reference, confidence: 0.8, evidence: 'mock phrase match' }));
    return { candidates, song: null };
  }
  async health() {
    return { ok: true, ms: 0, detail: 'Mock reasoning (no AI calls)' };
  }
}

let override: ReasoningProvider | null = null;
export function setReasoningProvider(p: ReasoningProvider | null): void {
  override = p;
}

export async function reasoningProvider(): Promise<ReasoningProvider | null> {
  if (override) return override;
  const cfg = await resolveProvider('REASONING');
  if (!cfg.enabled) return null;
  if (cfg.provider === 'MOCK') return new MockReasoning();
  if (!cfg.apiKey || !cfg.modelId) return null;
  return new ClaudeReasoning(cfg.apiKey, cfg.modelId);
}
