/**
 * Church auth: passwordless email codes. Signup collects details + consent, sends a code, and only
 * creates the account (with device, session and 7-day trial) after the code is verified.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { emails, noticeEmail, welcomeEmail } from '../integrations/email/templates.js';
import { audit } from '../lib/audit.js';
import { db } from '../lib/db.js';
import { AppError, errors } from '../lib/errors.js';
import { hit } from '../lib/redis.js';
import { cleanLine } from '../lib/sanitize.js';
import { clearUserCookies, COOKIES, setUserCookies } from '../http/cookies.js';
import { route } from '../http/route.js';
import { DeviceHint, Email, Me, OtpCode, PlanId, SendCodeResponse, VerifyCodeResponse } from '../http/schemas.js';
import { createUserSession, rotateUserSession } from '../http/sessions.js';
import { accountView, newAccountReference, subscriptionView, termsStatus } from '../services/accounts.js';
import { activateDevice, activeDevice, findOrCreateDevice } from '../services/devices.js';
import { sendEmail } from '../services/notify.js';
import { issueOtp, maskEmail, OTP_RESEND_SECONDS, resendOtp, verifyOtp } from '../services/otp.js';
import { pricingSettings } from '../services/pricing.js';
import { hashIp } from '../lib/crypto.js';
import { emailProvider } from '../integrations/email/index.js';

const SignupStart = z.object({
  name: z.string().transform(cleanLine).pipe(z.string().min(1, 'Enter a name').max(120)),
  email: Email,
  city: z.string().transform(cleanLine).pipe(z.string().min(1, 'Enter your city').max(80)),
  country: z.string().transform(cleanLine).pipe(z.string().min(1, 'Choose a country').max(80)),
  language: z.string().transform(cleanLine).pipe(z.string().min(1).max(40)).default('English'),
  defaultVersion: z.string().max(16).default('KJV'),
  licenceNumber: z.string().transform(cleanLine).pipe(z.string().max(60)).optional().or(z.literal('')),
  acceptTerms: z.literal(true, { error: 'Please accept the Terms of Service and Privacy Policy' }),
  plan: PlanId.optional(),
});

const Verify = DeviceHint.extend({ email: Email, code: OtpCode });

const SignupPayload = SignupStart.extend({ termsVersionId: z.string().nullable(), privacyVersionId: z.string().nullable() });

async function latestPublished(type: 'TERMS' | 'PRIVACY') {
  return db().legalVersion.findFirst({ where: { state: 'PUBLISHED', document: { type } }, orderBy: { version: 'desc' } });
}

export function authRoutes(app: FastifyInstance) {
  route(
    app,
    { method: 'POST', url: '/v1/auth/signup/start', auth: 'public', tags: ['auth'], summary: 'Start signup: details + consent, then email a 6-digit code', body: SignupStart, response: SendCodeResponse, rateLimit: { max: 10, timeWindow: '1 minute' } },
    async ({ body, req }) => {
      if (await db().user.findUnique({ where: { email: body.email } })) {
        throw errors.conflict('An account with this email already exists. Sign in instead.', { fields: { email: 'Account exists' } });
      }
      const settings = await pricingSettings();
      if (!settings.trialEnabled) throw new AppError('forbidden', 'Free trials are paused. Please contact support.');
      if ((await hit(`trial-starts:${new Date().toISOString().slice(0, 10)}`, 86400)) > settings.trialStartsPerDay) {
        throw errors.rateLimited('We have reached today’s limit for new trials. Please try again tomorrow.');
      }
      const [terms, privacy] = await Promise.all([latestPublished('TERMS'), latestPublished('PRIVACY')]);
      const payload = { ...body, termsVersionId: terms?.id ?? null, privacyVersionId: privacy?.id ?? null };
      return issueOtp({ email: body.email, purpose: 'SIGNUP', ip: req.ip, payload });
    },
  );

  route(
    app,
    { method: 'POST', url: '/v1/auth/signup/verify', auth: 'public', tags: ['auth'], summary: 'Verify the signup code: creates the account, device, session and 7-day trial', body: Verify, response: VerifyCodeResponse, rateLimit: { max: 20, timeWindow: '1 minute' } },
    async ({ body, req, reply }) => {
      const otp = await verifyOtp(body.email, 'SIGNUP', body.code);
      const details = SignupPayload.parse(otp.payload);
      if (await db().user.findUnique({ where: { email: body.email } })) throw errors.conflict('An account with this email already exists. Sign in instead.');
      const settings = await pricingSettings();
      const now = new Date();
      const trialEndsAt = new Date(now.getTime() + settings.trialDays * 86_400_000);
      const kjv = await db().bibleVersion.findFirst({ where: { code: { in: settings.trialVersionCodes }, status: 'ACTIVE' } });
      const terms = details.termsVersionId ? await db().legalVersion.findUnique({ where: { id: details.termsVersionId } }) : null;
      const user = await db().user.create({
        data: {
          reference: await newAccountReference(),
          email: body.email,
          churchName: details.name,
          city: details.city,
          country: details.country,
          presentationLanguage: details.language,
          defaultBibleCode: kjv?.code ?? settings.trialVersionCodes[0] ?? 'KJV',
          musicLicenceNo: details.licenceNumber || null,
          termsVersion: terms?.version ?? null,
          subscription: { create: { state: 'TRIAL', interval: 'MONTHLY', trialStartedAt: now, trialEndsAt } },
          ...(kjv ? { bibleVersions: { create: [{ versionId: kjv.id }] } } : {}),
          termsAcceptances: {
            create: [details.termsVersionId, details.privacyVersionId].filter((x): x is string => Boolean(x)).map((legalVersionId) => ({ legalVersionId, ipHash: hashIp(req.ip) })),
          },
        },
      });
      const device = await findOrCreateDevice(user.id, req, body);
      await activateDevice(user.id, device.id, 'FIRST_REGISTRATION', { type: 'USER', id: user.id, label: user.email });
      const { tokens } = await createUserSession(req, user.id, device.id, false);
      setUserCookies(reply, tokens);
      await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'account.created', targetType: 'User', targetId: user.id, after: { trialEndsAt } });
      await sendEmail(user.email, welcomeEmail(user.churchName, settings.trialDays), 'welcome');
      return { next: 'trial-started' as const };
    },
  );

  route(
    app,
    {
      method: 'POST',
      url: '/v1/auth/otp/resend',
      auth: 'public',
      tags: ['auth'],
      summary: 'Resend the latest code (60-second cooldown)',
      body: z.object({ email: Email, purpose: z.enum(['signup', 'login']) }),
      response: SendCodeResponse,
      rateLimit: { max: 10, timeWindow: '1 minute' },
    },
    async ({ body, req }) => {
      const purpose = body.purpose === 'signup' ? 'SIGNUP' : 'LOGIN';
      const prev = await db().emailOtp.findFirst({ where: { email: body.email, purpose } });
      if (!prev) return { sentTo: maskEmail(body.email), resendInSeconds: OTP_RESEND_SECONDS };
      return resendOtp(body.email, purpose, req.ip);
    },
  );

  route(
    app,
    { method: 'POST', url: '/v1/auth/login/start', auth: 'public', tags: ['auth'], summary: 'Email a sign-in code', body: z.object({ email: Email }), response: SendCodeResponse, rateLimit: { max: 10, timeWindow: '1 minute' } },
    async ({ body, req }) => {
      const user = await db().user.findUnique({ where: { email: body.email } });
      if (!user || user.status === 'DELETED') {
        // same response either way (no account enumeration); tell the inbox owner what happened
        if ((await hit(`otp:noacct:${body.email}`, 3600)) <= 2) {
          await sendEmail(body.email, noticeEmail('Sign-in attempt', 'No VerseFloo account for this email', ['Someone tried to sign in with this email, but there is no account for it. You can start a free trial instead.'], { label: 'Start a free trial', url: `${req.protocol}://${req.hostname}` }), 'login-no-account');
        }
        return { sentTo: maskEmail(body.email), resendInSeconds: OTP_RESEND_SECONDS };
      }
      if (user.status === 'SUSPENDED') throw new AppError('forbidden', 'This account is suspended. Please contact support@versefloo.com.');
      return issueOtp({ email: user.email, purpose: 'LOGIN', ip: req.ip, userId: user.id });
    },
  );

  route(
    app,
    { method: 'POST', url: '/v1/auth/login/verify', auth: 'public', tags: ['auth'], summary: 'Verify the sign-in code; checks the active device and terms', body: Verify, response: VerifyCodeResponse, rateLimit: { max: 20, timeWindow: '1 minute' } },
    async ({ body, req, reply }) => {
      await verifyOtp(body.email, 'LOGIN', body.code);
      const user = await db().user.findUnique({ where: { email: body.email } });
      if (!user || user.status !== 'ACTIVE') throw errors.unauthenticated('This account cannot sign in.');
      const device = await findOrCreateDevice(user.id, req, body);
      const active = await activeDevice(user.id);
      let pending = false;
      if (!active) await activateDevice(user.id, device.id, 'FIRST_REGISTRATION', { type: 'USER', id: user.id, label: user.email });
      else if (active.id !== device.id) pending = true;
      const { tokens } = await createUserSession(req, user.id, device.id, pending);
      setUserCookies(reply, tokens);
      await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'auth.login', targetType: 'User', targetId: user.id, after: { pendingDevice: pending } });
      if (pending) return { next: 'switch-device' as const };
      if ((await termsStatus(user.id)).mustAccept) return { next: 'terms-update' as const };
      return { next: 'console' as const };
    },
  );

  route(app, { method: 'POST', url: '/v1/auth/refresh', auth: 'public', tags: ['auth'], summary: 'Rotate the session using the refresh cookie', csrf: false, response: z.object({ ok: z.literal(true) }) }, async ({ req, reply }) => {
    const token = req.cookies[COOKIES.refresh()];
    const rotated = token ? await rotateUserSession(req, token) : null;
    if (!rotated) {
      clearUserCookies(reply);
      throw errors.unauthenticated('Your session has ended. Please sign in again.');
    }
    setUserCookies(reply, rotated.tokens);
    return { ok: true as const };
  });

  route(app, { method: 'POST', url: '/v1/auth/logout', auth: 'user-any-device', tags: ['auth'], summary: 'Sign out this session' }, async ({ user, reply }) => {
    await db().session.update({ where: { id: user.sessionId }, data: { revokedAt: new Date(), revokedReason: 'logout' } });
    clearUserCookies(reply);
  });

  route(app, { method: 'GET', url: '/v1/auth/me', auth: 'user-any-device', tags: ['auth'], summary: 'Current account, subscription, terms status', response: Me }, async ({ user }) => {
    const u = await db().user.findUniqueOrThrow({ where: { id: user.id } });
    return { account: accountView(u), subscription: await subscriptionView(user.id), terms: await termsStatus(user.id), pendingDevice: user.pendingDevice };
  });

  route(
    app,
    { method: 'POST', url: '/v1/auth/terms/accept', auth: 'user', tags: ['auth'], summary: 'Accept the latest published Terms', body: z.object({ version: z.string().regex(/^\d+$/) }) },
    async ({ user, body, req }) => {
      const terms = await db().legalVersion.findFirst({ where: { state: 'PUBLISHED', document: { type: 'TERMS' }, version: Number(body.version) } });
      if (!terms) throw errors.validation('That version of the Terms is not current. Reload and try again.');
      await db().userTermsAcceptance.upsert({
        where: { userId_legalVersionId: { userId: user.id, legalVersionId: terms.id } },
        create: { userId: user.id, legalVersionId: terms.id, ipHash: hashIp(req.ip) },
        update: {},
      });
      await db().user.update({ where: { id: user.id }, data: { termsVersion: terms.version } });
      await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'terms.accepted', targetType: 'LegalVersion', targetId: terms.id });
    },
  );

  // development/test only: read the mock outbox (never registered in production)
  if (process.env.NODE_ENV !== 'production') {
    route(app, { method: 'GET', url: '/v1/dev/outbox', auth: 'public', tags: ['dev'], summary: 'Mock email outbox (development only)', query: z.object({ to: z.string().optional() }) }, async ({ query }) => {
      const p = emailProvider() as { outbox?: Array<{ to: string; subject: string; text: string; at: string }> };
      const items = (p.outbox ?? []).filter((m) => !query.to || m.to === query.to.toLowerCase()).slice(-20);
      return { provider: emailProvider().name, items: items.map((m) => ({ to: m.to, subject: m.subject, text: m.text, at: m.at })) } as never;
    });
  }
  void emails;
}
