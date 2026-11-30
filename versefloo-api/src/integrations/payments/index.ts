/**
 * Payments: Paystack (official Checkout, Google Pay appears on the card channel when Paystack and
 * the customer's device support it) and a deterministic mock for development/tests.
 * The amount always comes from the server-side price snapshot, never from the client.
 */
import { env } from '../../config/env.js';
import { hmacSha512, safeEqual } from '../../lib/crypto.js';
import { fetchJson, ProviderError } from '../../lib/http.js';
import type { ProviderHealth } from '../types.js';

export type InitInput = {
  email: string;
  amountMinor: number;
  currency: string;
  reference: string;
  callbackUrl: string;
  metadata: Record<string, string | number | boolean>;
};

export type Verification = {
  reference: string;
  status: 'success' | 'failed' | 'abandoned' | 'pending' | 'reversed';
  amountMinor: number;
  currency: string;
  paidAt: Date | null;
  channel: string | null;
  providerRef: string | null;
  gatewayResponse: string | null;
  authorization: { code: string; brand: string | null; last4: string | null; reusable: boolean } | null;
  customerCode: string | null;
};

export interface PaymentsProvider {
  readonly name: 'paystack' | 'mock';
  initialize(input: InitInput): Promise<{ authorizationUrl: string; accessCode: string | null }>;
  verify(reference: string): Promise<Verification>;
  chargeAuthorization(input: { email: string; amountMinor: number; currency: string; reference: string; authorizationCode: string; metadata: Record<string, string | number | boolean> }): Promise<Verification>;
  refund(reference: string, amountMinor?: number): Promise<{ status: string }>;
  verifySignature(rawBody: Buffer, signature: string | undefined): boolean;
  health(): Promise<ProviderHealth>;
}

type PaystackEnvelope<T> = { status: boolean; message: string; data: T };
type PaystackTx = {
  id: number;
  reference: string;
  status: string;
  amount: number;
  currency: string;
  paid_at: string | null;
  channel: string | null;
  gateway_response: string | null;
  authorization?: { authorization_code: string; brand?: string; last4?: string; reusable?: boolean } | null;
  customer?: { customer_code?: string } | null;
};

function toVerification(d: PaystackTx): Verification {
  const s = d.status as Verification['status'];
  return {
    reference: d.reference,
    status: ['success', 'failed', 'abandoned', 'reversed'].includes(s) ? s : 'pending',
    amountMinor: d.amount,
    currency: d.currency,
    paidAt: d.paid_at ? new Date(d.paid_at) : null,
    channel: d.channel,
    providerRef: String(d.id),
    gatewayResponse: d.gateway_response,
    authorization: d.authorization?.authorization_code
      ? { code: d.authorization.authorization_code, brand: d.authorization.brand ?? null, last4: d.authorization.last4 ?? null, reusable: Boolean(d.authorization.reusable) }
      : null,
    customerCode: d.customer?.customer_code ?? null,
  };
}

class Paystack implements PaymentsProvider {
  readonly name = 'paystack' as const;
  constructor(private secret: string) {}
  private headers() {
    return { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json' };
  }
  private url(p: string) {
    return `${env().PAYSTACK_BASE_URL}${p}`;
  }
  async initialize(input: InitInput) {
    const { body, status } = await fetchJson<PaystackEnvelope<{ authorization_url: string; access_code: string; reference: string }>>(this.url('/transaction/initialize'), {
      provider: 'paystack',
      method: 'POST',
      headers: this.headers(),
      timeoutMs: 15_000,
      retries: 0, // never retry an initialise blindly; the reference is unique
      body: JSON.stringify({
        email: input.email,
        amount: input.amountMinor,
        currency: input.currency,
        reference: input.reference,
        callback_url: input.callbackUrl,
        metadata: input.metadata,
      }),
    });
    if (status >= 400 || !body?.status) throw new ProviderError('paystack', body?.message ?? `initialize failed (${status})`, status);
    return { authorizationUrl: body.data.authorization_url, accessCode: body.data.access_code };
  }
  async verify(reference: string) {
    const { body, status } = await fetchJson<PaystackEnvelope<PaystackTx>>(this.url(`/transaction/verify/${encodeURIComponent(reference)}`), {
      provider: 'paystack',
      headers: this.headers(),
      timeoutMs: 15_000,
    });
    if (status >= 400 || !body?.status) throw new ProviderError('paystack', body?.message ?? `verify failed (${status})`, status);
    return toVerification(body.data);
  }
  async chargeAuthorization(input: { email: string; amountMinor: number; currency: string; reference: string; authorizationCode: string; metadata: Record<string, string | number | boolean> }) {
    const { body, status } = await fetchJson<PaystackEnvelope<PaystackTx>>(this.url('/transaction/charge_authorization'), {
      provider: 'paystack',
      method: 'POST',
      headers: this.headers(),
      retries: 0,
      body: JSON.stringify({ email: input.email, amount: input.amountMinor, currency: input.currency, reference: input.reference, authorization_code: input.authorizationCode, metadata: input.metadata }),
    });
    if (status >= 400 || !body?.status) throw new ProviderError('paystack', body?.message ?? `charge failed (${status})`, status);
    return toVerification(body.data);
  }
  async refund(reference: string, amountMinor?: number) {
    const { body, status } = await fetchJson<PaystackEnvelope<{ status: string }>>(this.url('/refund'), {
      provider: 'paystack',
      method: 'POST',
      headers: this.headers(),
      retries: 0,
      body: JSON.stringify({ transaction: reference, ...(amountMinor ? { amount: amountMinor } : {}) }),
    });
    if (status >= 400 || !body?.status) throw new ProviderError('paystack', body?.message ?? `refund failed (${status})`, status);
    return { status: body.data.status };
  }
  verifySignature(rawBody: Buffer, signature: string | undefined) {
    if (!signature) return false;
    const secret = env().PAYSTACK_WEBHOOK_SECRET || this.secret;
    return safeEqual(hmacSha512(rawBody, secret), signature);
  }
  async health(): Promise<ProviderHealth> {
    const t = performance.now();
    try {
      const { status } = await fetchJson(this.url('/balance'), { provider: 'paystack', headers: this.headers(), timeoutMs: 8000, retries: 0 });
      const ms = Math.round(performance.now() - t);
      return status < 400 ? { ok: true, state: 'healthy', latencyMs: ms, detail: 'Paystack reachable' } : { ok: false, state: 'down', latencyMs: ms, detail: `HTTP ${status}` };
    } catch (e) {
      return { ok: false, state: 'down', latencyMs: null, detail: e instanceof Error ? e.message : 'unreachable' };
    }
  }
}

/**
 * Mock Paystack for development and tests. The "checkout" URL points at a dev-only API page that
 * lets a developer approve or decline. Verification reports exactly what that page recorded, so
 * nothing is ever marked paid without an explicit (mock) approval.
 */
export class MockPayments implements PaymentsProvider {
  readonly name = 'mock' as const;
  readonly secret = 'mock_webhook_secret_for_tests_only';
  private tx = new Map<string, Verification & { email: string }>();
  async initialize(input: InitInput) {
    this.tx.set(input.reference, {
      reference: input.reference,
      status: 'pending',
      amountMinor: input.amountMinor,
      currency: input.currency,
      paidAt: null,
      channel: null,
      providerRef: `mock_${input.reference}`,
      gatewayResponse: null,
      authorization: null,
      customerCode: 'CUS_mock',
      email: input.email,
    });
    return { authorizationUrl: `${env().API_URL}/v1/dev/paystack/checkout/${encodeURIComponent(input.reference)}`, accessCode: null };
  }
  /** Dev/test: simulate the customer completing (or failing) checkout. */
  complete(reference: string, outcome: 'success' | 'failed', amountMinor?: number) {
    const t = this.tx.get(reference);
    if (!t) throw new Error('unknown reference');
    t.status = outcome;
    if (amountMinor !== undefined) t.amountMinor = amountMinor;
    t.paidAt = outcome === 'success' ? new Date() : null;
    t.channel = 'card';
    t.authorization = outcome === 'success' ? { code: 'AUTH_mock', brand: 'visa', last4: '4081', reusable: true } : null;
    return t;
  }
  async verify(reference: string) {
    const t = this.tx.get(reference);
    if (!t) throw new ProviderError('paystack-mock', 'Transaction reference not found', 404);
    return { ...t };
  }
  async chargeAuthorization(input: { email: string; amountMinor: number; currency: string; reference: string }) {
    const v: Verification & { email: string } = {
      reference: input.reference,
      status: 'success',
      amountMinor: input.amountMinor,
      currency: input.currency,
      paidAt: new Date(),
      channel: 'card',
      providerRef: `mock_${input.reference}`,
      gatewayResponse: 'Approved (mock)',
      authorization: { code: 'AUTH_mock', brand: 'visa', last4: '4081', reusable: true },
      customerCode: 'CUS_mock',
      email: input.email,
    };
    this.tx.set(input.reference, v);
    return v;
  }
  async refund() {
    return { status: 'processed' };
  }
  sign(rawBody: Buffer | string): string {
    return hmacSha512(rawBody, this.secret);
  }
  verifySignature(rawBody: Buffer, signature: string | undefined) {
    return Boolean(signature) && safeEqual(hmacSha512(rawBody, this.secret), signature!);
  }
  async health(): Promise<ProviderHealth> {
    return { ok: true, state: 'degraded', latencyMs: 0, detail: 'Mock Paystack (no real payments)' };
  }
}

let provider: PaymentsProvider | null = null;

export function payments(): PaymentsProvider {
  if (provider) return provider;
  const e = env();
  if (e.PAYSTACK_MODE === 'live') {
    if (!e.PAYSTACK_SECRET_KEY) throw new Error('PAYSTACK_MODE=live but PAYSTACK_SECRET_KEY is empty');
    provider = new Paystack(e.PAYSTACK_SECRET_KEY);
  } else {
    provider = new MockPayments();
  }
  return provider;
}

export function setPayments(p: PaymentsProvider): void {
  provider = p;
}
