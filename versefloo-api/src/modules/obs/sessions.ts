/**
 * Which live session an OBS connection may join, and its resume tokens. There is one ObsSession
 * row per connection and session, so reconnecting never adds sessions. Ownership always comes from
 * the connection's account, never from what the client sends.
 */
import { canGoLive } from '../../domain/subscription.js';
import type { PresentationState } from '../../domain/presentation.js';
import type { ObsCtx } from '../../http/context.js';
import { SessionError } from '../../live/link.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { db } from '../../lib/db.js';
import { getPresentationState } from '../../realtime/bus.js';
import { getSubscription } from '../../services/accounts.js';

export type Joined = { state: PresentationState; resumeToken: string };

export async function subscriptionSummary(userId: string) {
  const { state } = await getSubscription(userId);
  return { state, canGoLive: canGoLive(state) };
}

export async function assertCanGoLive(userId: string): Promise<void> {
  if (!(await subscriptionSummary(userId)).canGoLive) throw new SessionError('subscription_inactive', 'Your VerseFloo subscription is not active. Open the VerseFloo dashboard to renew it.');
}

/** Join the church's current session. Returns null when nothing is live. */
export async function joinCurrent(obs: ObsCtx): Promise<Joined | null> {
  const state = await getPresentationState(obs.userId);
  if (!state) return null;
  await assertCanGoLive(obs.userId);
  const resumeToken = randomToken(24);
  const key = { connectionId: obs.connectionId, serviceSessionId: state.sessionId };
  const fresh = { resumeTokenHash: sha256(resumeToken), lastSeenAt: new Date(), leftAt: null };
  await db().obsSession.upsert({ where: { connectionId_serviceSessionId: key }, create: { ...key, ...fresh }, update: fresh });
  return { state, resumeToken };
}

/**
 * Rejoin after a reconnect. The token works once, only for the same connection and only while the
 * same session is live. It deliberately skips the subscription check, so a subscription that
 * expires during a service does not blank the stream after a network drop.
 */
export async function resumeSession(obs: ObsCtx, token: string): Promise<Joined | null> {
  const state = await getPresentationState(obs.userId);
  if (!state) return null;
  const resumeToken = randomToken(24);
  const { count } = await db().obsSession.updateMany({
    where: { resumeTokenHash: sha256(token), connectionId: obs.connectionId, serviceSessionId: state.sessionId, leftAt: null },
    data: { resumeTokenHash: sha256(resumeToken), lastSeenAt: new Date() },
  });
  return count === 1 ? { state, resumeToken } : null;
}

export async function leaveSession(obs: ObsCtx): Promise<void> {
  await db().obsSession.updateMany({ where: { connectionId: obs.connectionId, leftAt: null }, data: { leftAt: new Date() } });
}
