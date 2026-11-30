/**
 * Usage metering (pure). Talk time is counted in seconds between a live session's start and its
 * stop or disconnect timeout. The allowance resets at each billing-cycle boundary; annual plans
 * reset monthly on the subscription anchor day. A running session is never cut off: warnings go
 * out at 80% and 100%, and only NEW sessions are blocked once the allowance is used.
 */
import { addInterval } from './subscription.js';

export type CycleInput = {
  state: string;
  trialStartedAt: Date | null;
  trialEndsAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
};

/** The usage cycle containing `now`. */
export function cycleBounds(s: CycleInput, now: Date): { start: Date; end: Date } {
  if (s.state === 'TRIAL' && s.trialStartedAt && s.trialEndsAt) return { start: s.trialStartedAt, end: s.trialEndsAt };
  const anchor = s.currentPeriodStart ?? s.trialStartedAt ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  let start = anchor;
  // monthly sub-cycles from the anchor (covers annual plans and missing period end)
  for (let i = 0; i < 400; i++) {
    const next = addInterval(start, 'MONTHLY');
    if (next.getTime() > now.getTime()) return { start, end: next };
    start = next;
  }
  return { start, end: addInterval(start, 'MONTHLY') };
}

export type UsageSummary = {
  usedSeconds: number;
  allowanceSeconds: number;
  remainingSeconds: number;
  fraction: number;
  warning: 'none' | 'eighty' | 'exhausted';
};

export function summarise(usedSeconds: number, baseAllowanceSeconds: number, bonusSeconds = 0): UsageSummary {
  const allowance = Math.max(0, baseAllowanceSeconds + bonusSeconds);
  const used = Math.max(0, Math.floor(usedSeconds));
  const fraction = allowance === 0 ? 1 : used / allowance;
  return {
    usedSeconds: used,
    allowanceSeconds: allowance,
    remainingSeconds: Math.max(0, allowance - used),
    fraction,
    warning: fraction >= 1 ? 'exhausted' : fraction >= 0.8 ? 'eighty' : 'none',
  };
}

/** Starting a NEW session requires some allowance left. Running sessions are never stopped. */
export function canStartSession(summary: UsageSummary): boolean {
  return summary.remainingSeconds > 0;
}

/**
 * Warnings that should fire when usage moves from `before` to `after` seconds (each fires once).
 */
export function crossedWarnings(beforeSeconds: number, afterSeconds: number, allowanceSeconds: number): Array<'eighty' | 'exhausted'> {
  if (allowanceSeconds <= 0) return [];
  const out: Array<'eighty' | 'exhausted'> = [];
  const t80 = allowanceSeconds * 0.8;
  if (beforeSeconds < t80 && afterSeconds >= t80) out.push('eighty');
  if (beforeSeconds < allowanceSeconds && afterSeconds >= allowanceSeconds) out.push('exhausted');
  return out;
}

/** Elapsed seconds for a session, ending at the earlier of stop and last-activity + idle timeout. */
export function meteredSeconds(startedAt: Date, endedAt: Date, lastAudioAt: Date | null, idleTimeoutSeconds: number): number {
  let end = endedAt.getTime();
  if (lastAudioAt) end = Math.min(end, lastAudioAt.getTime() + idleTimeoutSeconds * 1000);
  return Math.max(0, Math.round((end - startedAt.getTime()) / 1000));
}
