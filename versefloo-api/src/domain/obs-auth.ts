/** OBS device authorization rules (pure), modelled on RFC 8628. */

/** No vowels or look-alike characters, so codes are easy to type and cannot spell words. */
export const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ23456789';
export const USER_CODE_LENGTH = 8;
export const DEVICE_CODE_TTL_SECONDS = 600;
export const POLL_INTERVAL_SECONDS = 5;
const SLOW_DOWN_SECONDS = 5;

/** "bcdf-ghjk" → "BCDFGHJK"; null when it cannot be a valid code. */
export function normaliseUserCode(input: string): string | null {
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  if (code.length !== USER_CODE_LENGTH) return null;
  return [...code].every((c) => USER_CODE_ALPHABET.includes(c)) ? code : null;
}

export function formatUserCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export type PollInput = {
  status: 'PENDING' | 'APPROVED' | 'DENIED' | 'CONSUMED';
  expiresAt: Date;
  lastPolledAt: Date | null;
  intervalSeconds: number;
};

export type PollResult = 'authorization_pending' | 'slow_down' | 'approved' | 'access_denied' | 'expired_token' | 'invalid_grant';

/** Answer to one poll. `slow_down` also lengthens the interval the client must keep. */
export function pollDecision(a: PollInput, now: Date): { result: PollResult; intervalSeconds: number } {
  const reply = (result: PollResult, intervalSeconds = a.intervalSeconds) => ({ result, intervalSeconds });
  if (a.status === 'CONSUMED') return reply('invalid_grant');
  if (a.expiresAt.getTime() <= now.getTime()) return reply('expired_token');
  if (a.status === 'DENIED') return reply('access_denied');
  if (a.lastPolledAt && now.getTime() - a.lastPolledAt.getTime() < a.intervalSeconds * 1000) return reply('slow_down', a.intervalSeconds + SLOW_DOWN_SECONDS);
  return reply(a.status === 'APPROVED' ? 'approved' : 'authorization_pending');
}
