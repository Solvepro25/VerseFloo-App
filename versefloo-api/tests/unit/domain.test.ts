import { describe, expect, it } from 'vitest';
import { activePrice, scheduledPrice, snapshot, suggestedAnnual, validatePriceChange, type PriceRow } from '../../src/domain/pricing.js';
import { addInterval, canGoLive, canTransition, dueEvent, InvalidTransition, toClientStatus, transition } from '../../src/domain/subscription.js';
import { canStartSession, crossedWarnings, cycleBounds, meteredSeconds, summarise } from '../../src/domain/usage.js';
import { deviceLabel, switchAvailability } from '../../src/domain/devices.js';
import { can, permissionForCustomerAction, wouldRemoveLastSuper, type Permission } from '../../src/domain/permissions.js';
import { decide, shouldFollowSong, validateThresholds, DEFAULT_THRESHOLDS, type Candidate } from '../../src/domain/decision.js';

const d = (s: string) => new Date(s);
const price = (p: Partial<PriceRow>): PriceRow => ({ id: Math.random().toString(36), interval: 'MONTHLY', amountMinor: 1000, currency: 'USD', effectiveFrom: d('2026-01-01'), published: true, createdAt: d('2026-01-01'), ...p });

describe('pricing (Starter/Growth/Ministry are dynamic, nothing hardcoded)', () => {
  it('no rows → no price (plan cannot be bought)', () => {
    expect(activePrice([], 'MONTHLY')).toBeNull();
  });
  it('unpublished prices never apply', () => {
    expect(activePrice([price({ published: false })], 'MONTHLY', d('2026-06-01'))).toBeNull();
  });
  it('latest effective published price wins; future prices wait', () => {
    const rows = [price({ amountMinor: 1000, effectiveFrom: d('2026-01-01') }), price({ amountMinor: 1500, effectiveFrom: d('2026-03-01') }), price({ amountMinor: 2000, effectiveFrom: d('2026-09-01') })];
    expect(activePrice(rows, 'MONTHLY', d('2026-02-01'))!.amountMinor).toBe(1000);
    expect(activePrice(rows, 'MONTHLY', d('2026-04-01'))!.amountMinor).toBe(1500);
    expect(scheduledPrice(rows, 'MONTHLY', d('2026-04-01'))!.amountMinor).toBe(2000);
    expect(activePrice(rows, 'ANNUAL', d('2026-04-01'))).toBeNull();
  });
  it('annual default = two free months, configurable', () => {
    expect(suggestedAnnual(1234, 2)).toBe(12340);
    expect(suggestedAnnual(1000, 0)).toBe(12000);
    expect(() => suggestedAnnual(0, 2)).toThrow();
    expect(() => suggestedAnnual(1000, 12)).toThrow();
  });
  it('validates admin price changes', () => {
    const now = d('2026-05-01T00:00:00Z');
    expect(validatePriceChange({ amountMinor: 1999, currency: 'USD', effectiveFrom: now, published: true }, now)).toEqual([]);
    expect(validatePriceChange({ amountMinor: 0, currency: 'USD', effectiveFrom: now, published: true }, now)).not.toEqual([]);
    expect(validatePriceChange({ amountMinor: 19.99, currency: 'USD', effectiveFrom: now, published: true }, now)).not.toEqual([]);
    expect(validatePriceChange({ amountMinor: 1000, currency: 'usd', effectiveFrom: now, published: true }, now)).not.toEqual([]);
    expect(validatePriceChange({ amountMinor: 1000, currency: 'USD', effectiveFrom: d('2026-04-01'), published: true }, now)).not.toEqual([]);
  });
  it('snapshot freezes plan + price at checkout', () => {
    const p = price({ amountMinor: 4321 });
    const s = snapshot({ code: 'GROWTH', name: 'Growth', talkMinutes: 1800, bibleVersionLimit: 15 }, p, d('2026-05-01'));
    expect(s).toMatchObject({ planCode: 'GROWTH', amountMinor: 4321, currency: 'USD', talkMinutes: 1800 });
  });
});

describe('subscription state machine', () => {
  it('happy path', () => {
    expect(transition('TRIAL', 'PAYMENT_SUCCEEDED')).toBe('ACTIVE');
    expect(transition('ACTIVE', 'PERIOD_ENDED_UNPAID')).toBe('GRACE');
    expect(transition('GRACE', 'PAYMENT_SUCCEEDED')).toBe('ACTIVE');
    expect(transition('GRACE', 'GRACE_ENDED')).toBe('EXPIRED');
    expect(transition('ACTIVE', 'CANCEL_REQUESTED')).toBe('CANCELLED_PENDING_END');
    expect(transition('CANCELLED_PENDING_END', 'RESUME_REQUESTED')).toBe('ACTIVE');
    expect(transition('CANCELLED_PENDING_END', 'PERIOD_ENDED_CANCELLED')).toBe('EXPIRED');
    expect(transition('ACTIVE', 'ADMIN_PAUSE')).toBe('PAUSED');
    expect(transition('PAUSED', 'ADMIN_UNPAUSE')).toBe('ACTIVE');
    expect(transition('TRIAL', 'TRIAL_ENDED')).toBe('EXPIRED');
  });
  it('rejects invalid transitions', () => {
    expect(() => transition('EXPIRED', 'CANCEL_REQUESTED')).toThrow(InvalidTransition);
    expect(canTransition('PAUSED', 'CANCEL_REQUESTED')).toBe(false);
    expect(canTransition('TRIAL', 'RESUME_REQUESTED')).toBe(false);
  });
  it('live access by state', () => {
    expect(canGoLive('TRIAL')).toBe(true);
    expect(canGoLive('GRACE')).toBe(true);
    expect(canGoLive('CANCELLED_PENDING_END')).toBe(true);
    expect(canGoLive('EXPIRED')).toBe(false);
    expect(canGoLive('PAUSED')).toBe(false);
  });
  it('due events for the scheduler', () => {
    const now = d('2026-05-10');
    expect(dueEvent({ state: 'TRIAL', trialEndsAt: d('2026-05-09'), currentPeriodEnd: null, graceUntil: null }, now)).toBe('TRIAL_ENDED');
    expect(dueEvent({ state: 'TRIAL', trialEndsAt: d('2026-05-11'), currentPeriodEnd: null, graceUntil: null }, now)).toBeNull();
    expect(dueEvent({ state: 'GRACE', trialEndsAt: null, currentPeriodEnd: null, graceUntil: d('2026-05-01') }, now)).toBe('GRACE_ENDED');
  });
  it('client status names', () => {
    expect(toClientStatus('EXPIRED', true)).toBe('trial-ended');
    expect(toClientStatus('EXPIRED', false)).toBe('expired');
    expect(toClientStatus('CANCELLED_PENDING_END', false)).toBe('active');
  });
  it('month arithmetic clamps to month end', () => {
    expect(addInterval(d('2026-01-31T10:00:00Z'), 'MONTHLY').toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addInterval(d('2026-02-15T00:00:00Z'), 'ANNUAL').toISOString()).toBe('2027-02-15T00:00:00.000Z');
  });
});

describe('usage metering', () => {
  it('trial cycle is the trial window', () => {
    const c = cycleBounds({ state: 'TRIAL', trialStartedAt: d('2026-05-01'), trialEndsAt: d('2026-05-08'), currentPeriodStart: null, currentPeriodEnd: null }, d('2026-05-03'));
    expect(c).toEqual({ start: d('2026-05-01'), end: d('2026-05-08') });
  });
  it('annual plans reset monthly from the anchor', () => {
    const s = { state: 'ACTIVE', trialStartedAt: null, trialEndsAt: null, currentPeriodStart: d('2026-01-15T00:00:00Z'), currentPeriodEnd: d('2027-01-15T00:00:00Z') };
    expect(cycleBounds(s, d('2026-03-20T00:00:00Z'))).toEqual({ start: d('2026-03-15T00:00:00Z'), end: d('2026-04-15T00:00:00Z') });
  });
  it('summary and warnings at 80% and 100%', () => {
    expect(summarise(2880, 3600).warning).toBe('eighty');
    expect(summarise(3600, 3600).warning).toBe('exhausted');
    expect(summarise(3600, 3600, 1800).warning).toBe('none');
    expect(canStartSession(summarise(3600, 3600))).toBe(false);
    expect(crossedWarnings(2800, 2900, 3600)).toEqual(['eighty']);
    expect(crossedWarnings(2800, 3700, 3600)).toEqual(['eighty', 'exhausted']);
    expect(crossedWarnings(3700, 3800, 3600)).toEqual([]);
  });
  it('metering stops at the idle timeout after the last audio', () => {
    const start = d('2026-05-01T10:00:00Z');
    expect(meteredSeconds(start, d('2026-05-01T11:00:00Z'), d('2026-05-01T11:00:00Z'), 300)).toBe(3600);
    expect(meteredSeconds(start, d('2026-05-01T12:00:00Z'), d('2026-05-01T10:30:00Z'), 300)).toBe(1800 + 300);
  });
});

describe('device switching', () => {
  const policy = { switchesPerYear: 6, cooldownDays: 30 };
  const now = d('2026-06-01T00:00:00Z');
  it('allowed with no history', () => {
    expect(switchAvailability([], policy, now)).toMatchObject({ canSwitchNow: true, switchesLeft: 6 });
  });
  it('cooldown blocks a second switch', () => {
    const r = switchAvailability([d('2026-05-20T00:00:00Z')], policy, now);
    expect(r).toMatchObject({ canSwitchNow: false, reason: 'cooldown', switchesLeft: 5 });
    expect(r.nextSwitchAt!.toISOString()).toBe('2026-06-19T00:00:00.000Z');
  });
  it('yearly limit over a rolling 365 days', () => {
    const hist = [0, 1, 2, 3, 4, 5].map((i) => new Date(d('2025-07-01T00:00:00Z').getTime() + i * 40 * 86_400_000));
    const r = switchAvailability(hist, policy, now);
    expect(r).toMatchObject({ canSwitchNow: false, reason: 'yearly-limit', switchesLeft: 0 });
    expect(switchAvailability(hist, policy, d('2026-07-02T00:00:00Z')).switchesLeft).toBe(1);
  });
  it('device labels', () => {
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36')).toBe('Chrome on Windows');
    expect(deviceLabel(undefined, 'Sanctuary laptop')).toBe('Sanctuary laptop');
  });
});

describe('admin permissions (matrix from design screen 66)', () => {
  const superOnly: Permission[] = ['pricing.manage', 'content.sources', 'platform.providers', 'platform.languages', 'payments.override', 'team.manage', 'legal.manage', 'seo.manage', 'audit.view', 'customers.suspend'];
  const both: Permission[] = ['customers.view', 'customers.act', 'payments.view', 'songs.moderate', 'support.view', 'health.view'];
  it('SUPER can do everything', () => {
    for (const p of [...superOnly, ...both]) expect(can('SUPER', p)).toBe(true);
  });
  it('SUPPORT is limited and can never change prices or payment amounts', () => {
    for (const p of both) expect(can('SUPPORT', p)).toBe(true);
    for (const p of superOnly) expect(can('SUPPORT', p), p).toBe(false);
    expect(can(undefined, 'customers.view')).toBe(false);
  });
  it('customer actions', () => {
    expect(permissionForCustomerAction('reset-device')).toBe('customers.act');
    expect(permissionForCustomerAction('grant-hours')).toBe('customers.act');
    expect(permissionForCustomerAction('suspend')).toBe('customers.suspend');
    expect(permissionForCustomerAction('grant-trial')).toBe('customers.suspend');
  });
  it('never remove or demote the last SUPER', () => {
    expect(wouldRemoveLastSuper(1, true, 'demote')).toBe(true);
    expect(wouldRemoveLastSuper(2, true, 'disable')).toBe(false);
    expect(wouldRemoveLastSuper(1, false, 'disable')).toBe(false);
  });
});

describe('AI thresholds and decision engine', () => {
  const c = (key: string, confidence: number): Candidate => ({ kind: 'scripture', key, label: key, confidence, layer: 'rule' });
  it('default auto-show threshold is 0.85', () => {
    expect(DEFAULT_THRESHOLDS.autoShow).toBe(0.85);
  });
  it('auto mode shows strong candidates', () => {
    expect(decide([c('JHN.3.16', 0.97)], { mode: 'auto', thresholds: DEFAULT_THRESHOLDS, currentKey: null })).toMatchObject({ action: 'show' });
  });
  it('manual mode never changes the screen automatically', () => {
    expect(decide([c('JHN.3.16', 0.99)], { mode: 'manual', thresholds: DEFAULT_THRESHOLDS, currentKey: null })).toMatchObject({ action: 'suggest' });
  });
  it('medium confidence → suggestion; low → nothing', () => {
    expect(decide([c('PSA.23', 0.8)], { mode: 'auto', thresholds: DEFAULT_THRESHOLDS, currentKey: null })).toMatchObject({ action: 'suggest' });
    expect(decide([c('PSA.23', 0.3)], { mode: 'auto', thresholds: DEFAULT_THRESHOLDS, currentKey: null })).toEqual({ action: 'none' });
  });
  it('ambiguous strong candidates are suggested, not shown', () => {
    expect(decide([c('A', 0.9), c('B', 0.89)], { mode: 'auto', thresholds: DEFAULT_THRESHOLDS, currentKey: null }).action).toBe('suggest');
  });
  it('does not re-show what is already on screen', () => {
    expect(decide([c('JHN.3.16', 0.97)], { mode: 'auto', thresholds: DEFAULT_THRESHOLDS, currentKey: 'JHN.3.16' })).toEqual({ action: 'none' });
  });
  it('admin-edited thresholds are validated', () => {
    expect(validateThresholds({ autoShow: 0.9, suggest: 0.5, songLock: 0.7 })).toEqual([]);
    expect(validateThresholds({ autoShow: 0.5, suggest: 0.9, songLock: 0.7 })).not.toEqual([]);
    expect(validateThresholds({ autoShow: 1.2, suggest: 0.5, songLock: 0.7 })).not.toEqual([]);
  });
  it('song following avoids jumping on weak matches', () => {
    expect(shouldFollowSong(0.5, null, { songId: 's1', stanza: 0 }, DEFAULT_THRESHOLDS)).toBe(false);
    expect(shouldFollowSong(0.8, null, { songId: 's1', stanza: 0 }, DEFAULT_THRESHOLDS)).toBe(true);
    expect(shouldFollowSong(0.8, { songId: 's1', stanza: 0 }, { songId: 's2', stanza: 0 }, DEFAULT_THRESHOLDS)).toBe(false);
    expect(shouldFollowSong(0.9, { songId: 's1', stanza: 0 }, { songId: 's2', stanza: 0 }, DEFAULT_THRESHOLDS)).toBe(true);
    expect(shouldFollowSong(0.8, { songId: 's1', stanza: 0 }, { songId: 's1', stanza: 1 }, DEFAULT_THRESHOLDS)).toBe(true);
  });
});
