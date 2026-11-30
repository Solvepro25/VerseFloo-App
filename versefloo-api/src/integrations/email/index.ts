/**
 * Email provider: Resend (official SDK) in production, an in-memory outbox in development and tests.
 * We never assume the sending domain is verified: Resend errors are surfaced, not swallowed.
 */
import { Resend } from 'resend';
import { branding } from '../../config/branding.js';
import { env } from '../../config/env.js';
import type { Email } from './templates.js';
import { notConfigured, type ProviderHealth } from '../types.js';

export type OutgoingEmail = Email & { to: string; tag: string };

export interface EmailProvider {
  readonly name: 'resend' | 'mock';
  send(msg: OutgoingEmail): Promise<{ id: string }>;
  health(): Promise<ProviderHealth>;
}

export class EmailError extends Error {}

class ResendEmail implements EmailProvider {
  readonly name = 'resend' as const;
  private client: Resend;
  constructor(apiKey: string) {
    this.client = new Resend(apiKey);
  }
  async send(msg: OutgoingEmail) {
    const { data, error } = await this.client.emails.send({
      from: env().EMAIL_FROM || branding.emailFrom,
      to: [msg.to],
      replyTo: env().SUPPORT_REPLY_TO || branding.replyTo,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      tags: [{ name: 'type', value: msg.tag.replace(/[^a-zA-Z0-9_-]/g, '_') }],
    });
    if (error || !data) throw new EmailError(`Resend rejected the email: ${error?.message ?? 'no id returned'}`);
    return { id: data.id };
  }
  async health(): Promise<ProviderHealth> {
    const t = performance.now();
    try {
      const { error } = await this.client.domains.list();
      const ms = Math.round(performance.now() - t);
      return error ? { ok: false, state: 'down', latencyMs: ms, detail: error.message } : { ok: true, state: 'healthy', latencyMs: ms, detail: 'Resend reachable' };
    } catch (e) {
      return { ok: false, state: 'down', latencyMs: null, detail: e instanceof Error ? e.message : 'unreachable' };
    }
  }
}

/** Deterministic mock: keeps sent emails in memory (dev/test only). Never claims delivery. */
export class MockEmail implements EmailProvider {
  readonly name = 'mock' as const;
  readonly outbox: Array<OutgoingEmail & { id: string; at: string }> = [];
  async send(msg: OutgoingEmail) {
    const id = `mock_${this.outbox.length + 1}`;
    this.outbox.push({ ...msg, id, at: new Date().toISOString() });
    if (this.outbox.length > 500) this.outbox.shift();
    return { id };
  }
  async health(): Promise<ProviderHealth> {
    return { ok: true, state: 'degraded', latencyMs: 0, detail: 'Mock email (nothing is delivered)' };
  }
  /** Latest email to an address (tests). */
  latest(to: string): (OutgoingEmail & { id: string }) | undefined {
    return [...this.outbox].reverse().find((m) => m.to === to);
  }
}

let provider: EmailProvider | null = null;

export function emailProvider(): EmailProvider {
  if (provider) return provider;
  const e = env();
  if (e.EMAIL_PROVIDER === 'resend') {
    if (!e.RESEND_API_KEY) throw new Error('EMAIL_PROVIDER=resend but RESEND_API_KEY is empty');
    provider = new ResendEmail(e.RESEND_API_KEY);
  } else {
    provider = new MockEmail();
  }
  return provider;
}

export function setEmailProvider(p: EmailProvider): void {
  provider = p;
}

export async function emailHealth(): Promise<ProviderHealth> {
  try {
    return await emailProvider().health();
  } catch (e) {
    return notConfigured(e instanceof Error ? e.message : 'not configured');
  }
}
