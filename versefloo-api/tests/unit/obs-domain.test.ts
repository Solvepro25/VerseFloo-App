/** Pure rules behind the shared presentation session and the OBS connection (no I/O). */
import { describe, expect, it } from 'vitest';
import { acceptUpdate, initialState, nextState } from '../../src/domain/presentation.js';
import { CommandLog, SerialQueue } from '../../src/domain/commands.js';
import { TalkClock } from '../../src/domain/usage.js';
import { normaliseUserCode, pollDecision } from '../../src/domain/obs-auth.js';
import { compareVersions, pluginSupport } from '../../src/domain/obs-releases.js';

const base = () => initialState({ sessionId: 's1', version: 3, bibleCode: 'KJV', mode: 'auto', appearance: null });

describe('presentation state', () => {
  it('starts cleared at sequence 1', () => {
    expect(base()).toMatchObject({ sessionId: 's1', version: 3, sequence: 1, item: { type: 'waiting' }, audioPublisher: null, listening: false });
  });

  it('raises the sequence by exactly one per change and leaves the previous state untouched', () => {
    const a = base();
    const b = nextState(a, { mode: 'manual' });
    const c = nextState(b, { bibleCode: 'WEB' });
    expect([a.sequence, b.sequence, c.sequence]).toEqual([1, 2, 3]);
    expect(a.mode).toBe('auto');
    expect(c).toMatchObject({ mode: 'manual', bibleCode: 'WEB', version: 3 });
  });

  it('ignores attempts to change identity or ordering fields through a patch', () => {
    const forged = { sessionId: 'evil', version: 99, sequence: 500, mode: 'manual' } as never;
    expect(nextState(base(), forged)).toMatchObject({ sessionId: 's1', version: 3, sequence: 2, mode: 'manual' });
  });
});

describe('client ordering rules', () => {
  const local = { version: 3, sequence: 10 };
  it.each([
    ['the next update', { version: 3, sequence: 11 }, false, 'apply'],
    ['a duplicate', { version: 3, sequence: 10 }, false, 'stale'],
    ['an out-of-order update', { version: 3, sequence: 9 }, false, 'stale'],
    ['an update from an old session', { version: 2, sequence: 999 }, false, 'stale'],
    ['a gap', { version: 3, sequence: 13 }, false, 'snapshot'],
    ['an update from a newer session', { version: 4, sequence: 1 }, false, 'snapshot'],
    ['a snapshot that closes a gap', { version: 3, sequence: 13 }, true, 'apply'],
    ['a snapshot of a newer session', { version: 4, sequence: 1 }, true, 'apply'],
    ['a repeat snapshot of the current state', { version: 3, sequence: 10 }, true, 'apply'],
    ['an old snapshot', { version: 3, sequence: 9 }, true, 'stale'],
  ] as const)('%s', (_name, incoming, snapshot, expected) => {
    expect(acceptUpdate(local, incoming, snapshot)).toBe(expected);
  });

  it('needs a snapshot before anything else', () => {
    expect(acceptUpdate(null, { version: 1, sequence: 1 }, false)).toBe('snapshot');
    expect(acceptUpdate(null, { version: 1, sequence: 7 }, true)).toBe('apply');
  });
});

describe('commands', () => {
  it('runs one at a time in arrival order, even when an earlier one is slower', async () => {
    const q = new SerialQueue();
    const log: string[] = [];
    const slow = q.run(async () => {
      log.push('a:start');
      await new Promise((r) => setTimeout(r, 20));
      log.push('a:end');
    });
    const fast = q.run(async () => void log.push('b'));
    await Promise.all([slow, fast]);
    expect(log).toEqual(['a:start', 'a:end', 'b']);
  });

  it('keeps running after a command fails, and reports the failure to its caller', async () => {
    const q = new SerialQueue();
    await expect(q.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(q.run(async () => 'ok')).resolves.toBe('ok');
  });

  it('runs a repeated command once and returns the first result, including while it is still running', async () => {
    const log = new CommandLog<number>(10);
    let runs = 0;
    const work = async () => {
      await new Promise((r) => setTimeout(r, 10));
      return ++runs;
    };
    const [a, b] = await Promise.all([log.once('obs1', 'c1', work), log.once('obs1', 'c1', work)]);
    expect([a, b, await log.once('obs1', 'c1', work)]).toEqual([1, 1, 1]);
    expect(runs).toBe(1);
  });

  it('keeps clients separate, and forgets only the oldest results', async () => {
    const log = new CommandLog<string>(2);
    expect(await log.once('obs1', 'c1', async () => 'one')).toBe('one');
    expect(await log.once('obs2', 'c1', async () => 'two')).toBe('two');
    await log.once('obs1', 'c2', async () => 'three'); // evicts obs1/c1
    expect(await log.once('obs2', 'c1', async () => 'again')).toBe('two');
    expect(await log.once('obs1', 'c1', async () => 'rerun')).toBe('rerun');
  });
});

describe('talk time across listening periods', () => {
  const t = (s: number) => new Date(Date.UTC(2026, 0, 4, 10, 0, s));

  it('counts only listening time, not present-only time before, between or after', () => {
    const clock = new TalkClock(300);
    clock.start(t(100));
    clock.audio(t(159));
    clock.stop(t(160));
    clock.start(t(500));
    clock.audio(t(520));
    clock.stop(t(530));
    expect(clock.seconds(t(9000))).toBe(90);
  });

  it('is not started twice, so a handover or second client never double counts', () => {
    const clock = new TalkClock(300);
    clock.start(t(0));
    clock.start(t(30));
    clock.audio(t(60));
    clock.stop(t(60));
    clock.stop(t(90));
    expect(clock.seconds(t(90))).toBe(60);
  });

  it('caps a silent period at the last audio plus the idle timeout', () => {
    const clock = new TalkClock(10);
    clock.start(t(0));
    clock.audio(t(5));
    expect(clock.seconds(t(100))).toBe(15);
    clock.stop(t(100));
    expect(clock.seconds(t(200))).toBe(15);
  });

  it('caps a period that never received audio at the idle timeout', () => {
    const clock = new TalkClock(10);
    clock.start(t(0));
    clock.stop(t(100));
    expect(clock.seconds(t(100))).toBe(10);
  });
});

describe('device authorization', () => {
  const now = new Date('2026-12-01T10:00:00Z');
  const pending = { status: 'PENDING' as const, expiresAt: new Date('2026-12-01T10:10:00Z'), lastPolledAt: null as Date | null, intervalSeconds: 5 };

  it('normalises typed user codes and rejects malformed ones', () => {
    expect(normaliseUserCode(' bcdf-ghjk ')).toBe('BCDFGHJK');
    expect(normaliseUserCode('BCDF GHJK')).toBe('BCDFGHJK');
    expect(normaliseUserCode('BCDF-GHJ')).toBeNull();
    expect(normaliseUserCode('BCDF-GHJ!')).toBeNull();
  });

  it('answers pending, then slows down a client that polls too fast', () => {
    expect(pollDecision(pending, now)).toEqual({ result: 'authorization_pending', intervalSeconds: 5 });
    expect(pollDecision({ ...pending, lastPolledAt: new Date(now.getTime() - 2000) }, now)).toEqual({ result: 'slow_down', intervalSeconds: 10 });
    expect(pollDecision({ ...pending, lastPolledAt: new Date(now.getTime() - 5000) }, now)).toEqual({ result: 'authorization_pending', intervalSeconds: 5 });
  });

  it('enforces the interval after approval too', () => {
    expect(pollDecision({ ...pending, status: 'APPROVED', lastPolledAt: new Date(now.getTime() - 1000) }, now).result).toBe('slow_down');
    expect(pollDecision({ ...pending, status: 'APPROVED' }, now).result).toBe('approved');
  });

  it('reports denied, used and expired codes; expiry beats approval', () => {
    expect(pollDecision({ ...pending, status: 'DENIED' }, now).result).toBe('access_denied');
    expect(pollDecision({ ...pending, status: 'CONSUMED' }, now).result).toBe('invalid_grant');
    expect(pollDecision({ ...pending, status: 'APPROVED', expiresAt: now }, now).result).toBe('expired_token');
  });
});

describe('plugin version support', () => {
  it('compares versions numerically, with pre-releases before their release', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0-beta.2', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0-beta.10', '1.0.0-beta.2')).toBeGreaterThan(0);
    expect(() => compareVersions('1.0', '1.0.0')).toThrow(/version/i);
  });

  const rules = { minimumVersion: '1.2.0', releases: [{ version: '1.3.0', support: 'DEPRECATED' as const }, { version: '1.4.0', support: 'DISABLED' as const }, { version: '1.5.0', support: 'SUPPORTED' as const }] };
  it.each([
    ['1.1.9', 'disabled'],
    ['1.3.0', 'deprecated'],
    ['1.4.0', 'disabled'],
    ['1.5.0', 'supported'],
    ['1.6.0', 'supported'], // a newer build not listed yet is allowed
    ['not-a-version', 'disabled'],
  ])('%s is %s', (version, expected) => {
    expect(pluginSupport(version, rules)).toBe(expected);
  });

  it('supports any valid version when no minimum is set', () => {
    expect(pluginSupport('0.1.0', { minimumVersion: null, releases: [] })).toBe('supported');
  });
});
