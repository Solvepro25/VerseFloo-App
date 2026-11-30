/**
 * Device switching rules (pure): one active device per subscription, a yearly limit of self-service
 * switches over a rolling 365 days (default 6), and a cooldown between switches (default 30 days).
 */
export type SwitchPolicy = { switchesPerYear: number; cooldownDays: number };

export type SwitchAvailability = {
  canSwitchNow: boolean;
  switchesUsed: number;
  switchesLeft: number;
  nextSwitchAt: Date | null;
  reason: 'ok' | 'yearly-limit' | 'cooldown';
};

const DAY = 86_400_000;

/** `history` = timestamps of past self-service switches (any order). */
export function switchAvailability(history: Date[], policy: SwitchPolicy, now: Date): SwitchAvailability {
  const yearAgo = now.getTime() - 365 * DAY;
  const inWindow = history.filter((d) => d.getTime() > yearAgo).sort((a, b) => a.getTime() - b.getTime());
  const used = inWindow.length;
  const left = Math.max(0, policy.switchesPerYear - used);
  const last = inWindow[inWindow.length - 1];
  const cooldownEnds = last ? new Date(last.getTime() + policy.cooldownDays * DAY) : null;

  if (left === 0) {
    // the oldest switch in the window must age out
    const oldest = inWindow[0]!;
    return { canSwitchNow: false, switchesUsed: used, switchesLeft: 0, nextSwitchAt: new Date(oldest.getTime() + 365 * DAY), reason: 'yearly-limit' };
  }
  if (cooldownEnds && cooldownEnds.getTime() > now.getTime()) {
    return { canSwitchNow: false, switchesUsed: used, switchesLeft: left, nextSwitchAt: cooldownEnds, reason: 'cooldown' };
  }
  return { canSwitchNow: true, switchesUsed: used, switchesLeft: left, nextSwitchAt: null, reason: 'ok' };
}

/** Human device label from a user agent ("Chrome on Windows"). */
export function deviceLabel(userAgent: string | undefined, hint?: string | null): string {
  if (hint && hint.trim()) return hint.trim().slice(0, 60);
  const ua = userAgent ?? '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : 'device';
  return `${browser} on ${os}`;
}
