/**
 * Subscription state machine (pure). States: TRIAL, ACTIVE, GRACE, EXPIRED, PAUSED,
 * CANCELLED_PENDING_END. Every transition the API performs goes through `transition()`.
 */
export type SubState = 'TRIAL' | 'ACTIVE' | 'GRACE' | 'EXPIRED' | 'PAUSED' | 'CANCELLED_PENDING_END';

export type SubEvent =
  | 'PAYMENT_SUCCEEDED'
  | 'TRIAL_ENDED'
  | 'PERIOD_ENDED_UNPAID'
  | 'GRACE_ENDED'
  | 'CANCEL_REQUESTED'
  | 'RESUME_REQUESTED'
  | 'PERIOD_ENDED_CANCELLED'
  | 'ADMIN_PAUSE'
  | 'ADMIN_UNPAUSE'
  | 'ADMIN_GRANT_TRIAL'
  | 'ADMIN_END_TRIAL'
  | 'ADMIN_EXTEND';

const T: Record<SubState, Partial<Record<SubEvent, SubState>>> = {
  TRIAL: {
    PAYMENT_SUCCEEDED: 'ACTIVE',
    TRIAL_ENDED: 'EXPIRED',
    ADMIN_END_TRIAL: 'EXPIRED',
    ADMIN_GRANT_TRIAL: 'TRIAL',
    ADMIN_PAUSE: 'PAUSED',
    ADMIN_EXTEND: 'TRIAL',
  },
  ACTIVE: {
    PAYMENT_SUCCEEDED: 'ACTIVE',
    PERIOD_ENDED_UNPAID: 'GRACE',
    CANCEL_REQUESTED: 'CANCELLED_PENDING_END',
    ADMIN_PAUSE: 'PAUSED',
    ADMIN_EXTEND: 'ACTIVE',
  },
  GRACE: {
    PAYMENT_SUCCEEDED: 'ACTIVE',
    GRACE_ENDED: 'EXPIRED',
    CANCEL_REQUESTED: 'EXPIRED',
    ADMIN_PAUSE: 'PAUSED',
    ADMIN_EXTEND: 'ACTIVE',
  },
  EXPIRED: {
    PAYMENT_SUCCEEDED: 'ACTIVE',
    ADMIN_GRANT_TRIAL: 'TRIAL',
    ADMIN_EXTEND: 'ACTIVE',
  },
  PAUSED: {
    ADMIN_UNPAUSE: 'ACTIVE',
    PAYMENT_SUCCEEDED: 'ACTIVE',
  },
  CANCELLED_PENDING_END: {
    RESUME_REQUESTED: 'ACTIVE',
    PERIOD_ENDED_CANCELLED: 'EXPIRED',
    PAYMENT_SUCCEEDED: 'ACTIVE',
    ADMIN_PAUSE: 'PAUSED',
    ADMIN_EXTEND: 'CANCELLED_PENDING_END',
  },
};

export class InvalidTransition extends Error {
  constructor(
    readonly from: SubState,
    readonly event: SubEvent,
  ) {
    super(`Cannot apply ${event} to a ${from} subscription`);
  }
}

export function canTransition(from: SubState, event: SubEvent): boolean {
  return T[from][event] !== undefined;
}

export function transition(from: SubState, event: SubEvent): SubState {
  const to = T[from][event];
  if (!to) throw new InvalidTransition(from, event);
  return to;
}

/** Can the church use the live console (start a NEW session)? Usage limits are checked separately. */
export function canGoLive(state: SubState): boolean {
  return state === 'TRIAL' || state === 'ACTIVE' || state === 'GRACE' || state === 'CANCELLED_PENDING_END';
}

/** Which state should a subscription be in at `now` given its dates (used by the expiry jobs). */
export function dueEvent(
  s: { state: SubState; trialEndsAt: Date | null; currentPeriodEnd: Date | null; graceUntil: Date | null },
  now: Date,
): SubEvent | null {
  if (s.state === 'TRIAL' && s.trialEndsAt && s.trialEndsAt <= now) return 'TRIAL_ENDED';
  if (s.state === 'ACTIVE' && s.currentPeriodEnd && s.currentPeriodEnd <= now) return 'PERIOD_ENDED_UNPAID';
  if (s.state === 'GRACE' && s.graceUntil && s.graceUntil <= now) return 'GRACE_ENDED';
  if (s.state === 'CANCELLED_PENDING_END' && s.currentPeriodEnd && s.currentPeriodEnd <= now) return 'PERIOD_ENDED_CANCELLED';
  return null;
}

/** Frontend status names (packages/api-types SubscriptionStatus). */
export function toClientStatus(state: SubState, hadTrialOnly: boolean): 'trialing' | 'trial-ended' | 'active' | 'grace' | 'expired' | 'paused' {
  switch (state) {
    case 'TRIAL':
      return 'trialing';
    case 'ACTIVE':
    case 'CANCELLED_PENDING_END':
      return 'active';
    case 'GRACE':
      return 'grace';
    case 'PAUSED':
      return 'paused';
    case 'EXPIRED':
      return hadTrialOnly ? 'trial-ended' : 'expired';
  }
}

export function addInterval(start: Date, interval: 'MONTHLY' | 'ANNUAL'): Date {
  const d = new Date(start.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (interval === 'ANNUAL' ? 12 : 1));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}
