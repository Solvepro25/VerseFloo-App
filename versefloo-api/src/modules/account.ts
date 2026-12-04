/** Account settings, presentation settings, usage, service history and in-app support. */
import type { FastifyInstance } from 'fastify';
import type { User } from '@prisma/client';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { db } from '../lib/db.js';
import { errors } from '../lib/errors.js';
import { cleanLine, cleanText } from '../lib/sanitize.js';
import { hit } from '../lib/redis.js';
import { route, IdParams } from '../http/route.js';
import { Account, AppearanceSettings, AudienceTheme, Presentation, Usage } from '../http/schemas.js';
import { reloadLiveSettings } from '../live/link.js';
import { accountView, usageFor } from '../services/accounts.js';
import { cycleBounds } from '../domain/usage.js';

const AccountUpdate = z.object({
  name: z.string().transform(cleanLine).pipe(z.string().min(1, 'Enter a name').max(120)),
  email: z.string().optional(),
  city: z.string().transform(cleanLine).pipe(z.string().min(1, 'Enter your city').max(80)),
  country: z.string().transform(cleanLine).pipe(z.string().min(1).max(80)),
  language: z.string().transform(cleanLine).pipe(z.string().min(1).max(40)),
  defaultVersion: z.string().max(16).optional(),
  licenceNumber: z.string().transform(cleanLine).pipe(z.string().max(60)).optional().or(z.literal('')),
  theme: AudienceTheme.optional(),
  microphoneId: z.string().max(200).optional(),
});

function fmtDuration(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

function presentationView(u: User) {
  const appearance = AppearanceSettings.safeParse(u.presentationAppearance);
  return { theme: accountView(u).theme, ...(u.microphoneId ? { microphoneId: u.microphoneId } : {}), autoShow: u.autoShow, language: u.presentationLanguage, ...(appearance.success ? { appearance: appearance.data } : {}) };
}

export function accountRoutes(app: FastifyInstance) {
  route(app, { method: 'GET', url: '/v1/account', auth: 'user', tags: ['account'], summary: 'Church details', response: Account }, async ({ user }) => accountView(await db().user.findUniqueOrThrow({ where: { id: user.id } })));

  route(app, { method: 'PUT', url: '/v1/account', auth: 'user', tags: ['account'], summary: 'Update church details (email changes go through support)', body: AccountUpdate, response: Account }, async ({ user, body }) => {
    const before = await db().user.findUniqueOrThrow({ where: { id: user.id } });
    if (body.email && body.email.toLowerCase() !== before.email) throw errors.validation('To change your sign-in email, contact support@versefloo.com.', { email: 'Contact support to change your email' });
    const u = await db().user.update({
      where: { id: user.id },
      data: {
        churchName: body.name,
        city: body.city,
        country: body.country,
        presentationLanguage: body.language,
        musicLicenceNo: body.licenceNumber || null,
        ...(body.theme ? { audienceTheme: body.theme } : {}),
        ...(body.microphoneId !== undefined ? { microphoneId: body.microphoneId || null } : {}),
      },
    });
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'account.updated', targetType: 'User', targetId: user.id, before: { name: before.churchName, city: before.city, country: before.country }, after: { name: u.churchName, city: u.city, country: u.country } });
    return accountView(u);
  });

  route(app, { method: 'GET', url: '/v1/settings/presentation', auth: 'user', tags: ['account'], summary: 'Audience theme, microphone, auto-show, language', response: Presentation }, async ({ user }) => {
    const u = await db().user.findUniqueOrThrow({ where: { id: user.id } });
    return presentationView(u);
  });

  route(app, { method: 'PUT', url: '/v1/settings/presentation', auth: 'user', tags: ['account'], summary: 'Save presentation settings', body: Presentation, response: Presentation }, async ({ user, body }) => {
    const lang = await db().languageSupport.findFirst({ where: { name: body.language } });
    if (lang && !lang.enabled) throw errors.validation(`${body.language} is not available yet.`, { language: 'Not available' });
    const u = await db().user.update({ where: { id: user.id }, data: { audienceTheme: body.theme, microphoneId: body.microphoneId ?? null, autoShow: body.autoShow, presentationLanguage: body.language, ...(body.appearance ? { presentationAppearance: body.appearance } : {}) } });
    if (body.appearance) await reloadLiveSettings(user.id);
    return presentationView(u);
  });

  route(app, { method: 'GET', url: '/v1/usage', auth: 'user', tags: ['usage'], summary: 'Talk-time used in the current cycle', response: Usage }, async ({ user }) => usageFor(user.id));

  route(
    app,
    {
      method: 'GET',
      url: '/v1/usage/history',
      auth: 'user',
      tags: ['usage'],
      summary: 'Usage per cycle (last 12 cycles)',
      response: z.array(z.object({ cycleStart: z.string(), cycleEnd: z.string(), usedSeconds: z.number().int(), sessions: z.number().int() })),
    },
    async ({ user }) => {
      const sub = await db().subscription.findUniqueOrThrow({ where: { userId: user.id } });
      const out: Array<{ cycleStart: string; cycleEnd: string; usedSeconds: number; sessions: number }> = [];
      let at = new Date();
      for (let i = 0; i < 12; i++) {
        const { start, end } = cycleBounds({ ...sub, state: i === 0 ? sub.state : 'ACTIVE' }, at);
        const agg = await db().usageLedger.aggregate({ where: { userId: user.id, occurredAt: { gte: start, lt: end } }, _sum: { seconds: true }, _count: true });
        out.push({ cycleStart: start.toISOString(), cycleEnd: end.toISOString(), usedSeconds: agg._sum.seconds ?? 0, sessions: agg._count });
        at = new Date(start.getTime() - 1000);
        if (start < sub.createdAt) break;
      }
      return out;
    },
  );

  route(
    app,
    {
      method: 'GET',
      url: '/v1/history',
      auth: 'user',
      tags: ['history'],
      summary: 'Service history (metadata only; no transcripts are ever stored)',
      response: z.object({
        stats: z.object({ hoursUsed: z.number(), hoursIncluded: z.number(), resetsAt: z.string(), services: z.number().int(), itemsShown: z.number().int() }),
        services: z.array(z.object({ id: z.string(), day: z.string(), time: z.string(), length: z.string(), hours: z.number(), scriptures: z.number().int(), songs: z.number().int() })),
      }),
    },
    async ({ user }) => {
      const usage = await usageFor(user.id);
      const sessions = await db().serviceSession.findMany({ where: { userId: user.id, endedAt: { not: null } }, orderBy: { startedAt: 'desc' }, take: 50, include: { events: { select: { kind: true } } } });
      const inCycle = sessions.filter((s) => s.startedAt >= new Date(usage.cycleStart));
      return {
        stats: {
          hoursUsed: usage.hoursUsed,
          hoursIncluded: usage.hoursIncluded,
          resetsAt: usage.cycleEnd,
          services: inCycle.length,
          itemsShown: inCycle.reduce((n, s) => n + s.events.filter((e) => e.kind === 'SCRIPTURE' || e.kind === 'SONG').length, 0),
        },
        services: sessions.map((s) => ({
          id: s.id,
          day: s.startedAt.toISOString().slice(0, 10),
          time: s.startedAt.toISOString().slice(11, 16),
          length: fmtDuration(s.durationSeconds),
          hours: Math.round((s.durationSeconds / 3600) * 100) / 100,
          scriptures: s.events.filter((e) => e.kind === 'SCRIPTURE').length,
          songs: s.events.filter((e) => e.kind === 'SONG').length,
        })),
      };
    },
  );

  route(app, { method: 'GET', url: '/v1/history/:id', auth: 'user', tags: ['history'], summary: 'What was shown in one service', params: IdParams, response: z.array(z.object({ label: z.string(), time: z.string(), trigger: z.string().nullable() })) }, async ({ user, params }) => {
    const s = await db().serviceSession.findUnique({ where: { id: params.id }, include: { events: { orderBy: { at: 'asc' } } } });
    if (!s || s.userId !== user.id) throw errors.notFound('Service');
    return s.events
      .filter((e) => e.kind === 'SCRIPTURE' || e.kind === 'SONG')
      .map((e) => ({ label: e.kind === 'SCRIPTURE' ? `${e.reference ?? ''} (${e.bibleCode ?? ''})` : `${e.songTitle ?? 'Song'}${e.stanzaIndex !== null ? `, stanza ${e.stanzaIndex + 1}` : ''}`, time: e.at.toISOString().slice(11, 16), trigger: e.trigger }));
  });

  route(
    app,
    {
      method: 'POST',
      url: '/v1/support/messages',
      auth: 'user',
      tags: ['support'],
      summary: 'Message support from inside the app',
      body: z.object({ message: z.string().max(4000).transform(cleanText).pipe(z.string().min(10, 'Tell us a little more (10 characters or more)')) }),
      response: z.object({ id: z.string(), receivedAt: z.string() }),
      status: 201,
    },
    async ({ user, body }) => {
      if ((await hit(`support:${user.id}`, 3600)) > 10) throw errors.rateLimited();
      const u = await db().user.findUniqueOrThrow({ where: { id: user.id } });
      const m = await db().supportMessage.create({ data: { userId: u.id, name: u.churchName, email: u.email, message: body.message, source: 'in-app' } });
      return { id: m.id, receivedAt: m.createdAt.toISOString() };
    },
  );
}
