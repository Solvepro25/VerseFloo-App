/**
 * Song library: search, details, set management, contributions with Credits, edit/resubmit, reports.
 * Credits are attribution (plain text, stored exactly, never rendered as HTML) and are separate from
 * the rights declaration. Every new or edited contribution goes to the pending moderation queue.
 */
import type { FastifyInstance } from 'fastify';
import type { Prisma, Song as SongRow, SongStanza } from '@prisma/client';
import { z } from 'zod';
import { CreditsField, SongInput, stanzasFrom } from '../domain/credits.js';
import { audit } from '../lib/audit.js';
import { db } from '../lib/db.js';
import { errors } from '../lib/errors.js';
import { hit } from '../lib/redis.js';
import { cleanText } from '../lib/sanitize.js';
import { route, IdParams } from '../http/route.js';
import { Contribution, MySongs, Song, SongSummary } from '../http/schemas.js';

type Row = SongRow & { _count?: { inSets: number } };

const rightsView = (s: SongRow, userId: string) =>
  s.status !== 'APPROVED' && s.contributorId === userId ? ('in-review' as const) : s.rights === 'PUBLIC_DOMAIN' ? ('public-domain' as const) : s.rights === 'LICENSED' ? ('licensed' as const) : ('community' as const);

function summary(s: Row, userId: string, inSet: boolean): z.infer<typeof SongSummary> {
  return { id: s.id, title: s.title, author: s.author, credits: s.credits, language: s.language, rights: rightsView(s, userId), usedBy: s.usageCount, inSet, mine: s.contributorId === userId };
}

function contribution(s: SongRow): z.infer<typeof Contribution> {
  const status = s.status === 'APPROVED' ? ('approved' as const) : s.status === 'PENDING' ? ('in-review' as const) : ('rejected' as const);
  const note = s.status === 'APPROVED' ? 'Approved and in the shared library.' : s.status === 'PENDING' ? 'Waiting for review. Usually within 2 working days.' : (s.rejectionReason ?? (s.status === 'REMOVED' ? 'Removed from the library.' : 'Not approved.'));
  return { id: s.id, title: s.title, author: s.author, credits: s.credits, language: s.language, status, note, submittedAt: s.createdAt.toISOString() };
}

async function visibleSong(id: string, userId: string) {
  const s = await db().song.findUnique({ where: { id }, include: { stanzas: { orderBy: { ordinal: 'asc' } } } });
  if (!s || s.status === 'REMOVED' || (s.status !== 'APPROVED' && s.contributorId !== userId)) throw errors.notFound('Song');
  return s;
}

function detail(s: SongRow & { stanzas: SongStanza[] }, userId: string, inSet: boolean): z.infer<typeof Song> {
  return {
    ...summary(s, userId, inSet),
    stanzas: s.stanzas.map((x) => x.text),
    stanzaLabels: s.stanzas.map((x) => x.label),
    status: s.status.toLowerCase() as 'pending' | 'approved' | 'rejected' | 'removed',
    displayCredits: s.displayCredits,
    permissionSource: s.contributorId === userId ? s.permissionSource : null,
    canEdit: s.contributorId === userId && (s.status === 'PENDING' || s.status === 'REJECTED'),
  };
}

const SongUpdate = SongInput.extend({ credits: CreditsField.nullable().optional() });

export function songRoutes(app: FastifyInstance) {
  route(
    app,
    {
      method: 'GET',
      url: '/v1/songs',
      auth: 'user',
      tags: ['songs'],
      summary: 'Search the shared library (title, author, credits, lyrics)',
      query: z.object({
        q: z.string().max(100).optional(),
        rights: z.enum(['all', 'public-domain', 'licensed', 'community']).default('all'),
        language: z.string().max(40).optional(),
        page: z.coerce.number().int().min(1).max(500).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20),
      }),
      response: z.object({ items: z.array(SongSummary), total: z.number().int(), catalogueSize: z.number().int() }),
    },
    async ({ user, query }) => {
      const rights = { 'public-domain': 'PUBLIC_DOMAIN', licensed: 'LICENSED', community: 'COMMUNITY' } as const;
      const where: Prisma.SongWhereInput = {
        OR: [{ status: 'APPROVED' }, { status: 'PENDING', contributorId: user.id }],
        ...(query.rights !== 'all' ? { rights: rights[query.rights] } : {}),
        ...(query.language ? { language: { equals: query.language, mode: 'insensitive' } } : {}),
        ...(query.q
          ? {
              AND: [
                {
                  OR: [
                    { title: { contains: query.q, mode: 'insensitive' } },
                    { author: { contains: query.q, mode: 'insensitive' } },
                    { credits: { contains: query.q, mode: 'insensitive' } },
                    { stanzas: { some: { text: { contains: query.q, mode: 'insensitive' } } } },
                  ],
                },
              ],
            }
          : {}),
      };
      const [items, total, catalogueSize, set] = await Promise.all([
        db().song.findMany({ where, orderBy: [{ usageCount: 'desc' }, { title: 'asc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
        db().song.count({ where }),
        db().song.count({ where: { status: 'APPROVED' } }),
        db().userSong.findMany({ where: { userId: user.id }, select: { songId: true } }),
      ]);
      const inSet = new Set(set.map((s) => s.songId));
      return { items: items.map((s) => summary(s, user.id, inSet.has(s.id))), total, catalogueSize };
    },
  );

  route(app, { method: 'GET', url: '/v1/songs/mine', auth: 'user', tags: ['songs'], summary: 'My set and my contributions (with credits)', response: MySongs }, async ({ user }) => {
    const [set, mine] = await Promise.all([
      db().userSong.findMany({ where: { userId: user.id, song: { status: { not: 'REMOVED' } } }, include: { song: true }, orderBy: { addedAt: 'desc' } }),
      db().song.findMany({ where: { contributorId: user.id }, orderBy: { createdAt: 'desc' } }),
    ]);
    return { set: set.map((u) => summary(u.song, user.id, true)), contributions: mine.map(contribution) };
  });

  route(app, { method: 'GET', url: '/v1/songs/:id', auth: 'user', tags: ['songs'], summary: 'Song details including credits', params: IdParams, response: Song }, async ({ user, params }) => {
    const s = await visibleSong(params.id, user.id);
    const inSet = Boolean(await db().userSong.findUnique({ where: { userId_songId: { userId: user.id, songId: s.id } } }));
    return detail(s, user.id, inSet);
  });

  route(app, { method: 'POST', url: '/v1/songs', auth: 'user', tags: ['songs'], summary: 'Contribute a song (title, author, language, lyrics, credits, rights declaration)', body: SongInput, response: Contribution, status: 201 }, async ({ user, body }) => {
    if ((await hit(`songs:submit:${user.id}`, 3600)) > 10) throw errors.rateLimited('You have submitted a lot of songs in the last hour. Please try again later.');
    const stanzas = stanzasFrom(body.lyrics);
    if (!stanzas.length) throw errors.validation('Paste the lyrics', { lyrics: 'Paste the lyrics' });
    const song = await db().song.create({
      data: {
        title: body.title,
        author: body.author,
        credits: body.credits,
        language: body.language,
        rights: 'COMMUNITY',
        status: 'PENDING',
        contributorId: user.id,
        rightsAttested: true,
        rightsAttestedAt: new Date(),
        rightsStatement: 'I confirm I have the right to share these lyrics with other churches on VerseFloo.',
        permissionSource: body.permissionSource,
        stanzas: { create: stanzas },
      },
    });
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'song.submitted', targetType: 'Song', targetId: song.id, after: { title: song.title, author: song.author, credits: song.credits, language: song.language, rightsAttested: true } });
    return contribution(song);
  });

  route(app, { method: 'PUT', url: '/v1/songs/:id', auth: 'user', tags: ['songs'], summary: 'Edit and resubmit your own song (credits preserved unless changed)', params: IdParams, body: SongUpdate, response: Song }, async ({ user, params, body }) => {
    const s = await db().song.findUnique({ where: { id: params.id } });
    if (!s || s.contributorId !== user.id) throw errors.notFound('Song');
    if (s.status === 'APPROVED' || s.status === 'REMOVED') throw errors.conflict('Approved songs cannot be edited. Report a correction instead.');
    const credits = body.credits === undefined ? s.credits : body.credits;
    const stanzas = stanzasFrom(body.lyrics);
    const updated = await db().$transaction(async (tx) => {
      await tx.songStanza.deleteMany({ where: { songId: s.id } });
      return tx.song.update({
        where: { id: s.id },
        data: {
          title: body.title,
          author: body.author,
          credits,
          language: body.language,
          permissionSource: body.permissionSource ?? s.permissionSource,
          rightsAttested: true,
          rightsAttestedAt: new Date(),
          status: 'PENDING',
          rejectionReason: null,
          revision: { increment: 1 },
          stanzas: { create: stanzas },
        },
        include: { stanzas: { orderBy: { ordinal: 'asc' } } },
      });
    });
    await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'song.resubmitted', targetType: 'Song', targetId: s.id, before: { title: s.title, author: s.author, credits: s.credits }, after: { title: updated.title, author: updated.author, credits: updated.credits, revision: updated.revision } });
    return detail(updated, user.id, false);
  });

  route(app, { method: 'POST', url: '/v1/songs/:id/add', auth: 'user', tags: ['songs'], summary: 'Add to my set', params: IdParams, response: SongSummary }, async ({ user, params }) => {
    const s = await visibleSong(params.id, user.id);
    const existing = await db().userSong.findUnique({ where: { userId_songId: { userId: user.id, songId: s.id } } });
    if (!existing) {
      await db().$transaction([db().userSong.create({ data: { userId: user.id, songId: s.id } }), db().song.update({ where: { id: s.id }, data: { usageCount: { increment: 1 } } })]);
    }
    const fresh = await db().song.findUniqueOrThrow({ where: { id: s.id } });
    return summary(fresh, user.id, true);
  });

  route(app, { method: 'DELETE', url: '/v1/songs/:id/remove', auth: 'user', tags: ['songs'], summary: 'Remove from my set', params: IdParams, response: SongSummary }, async ({ user, params }) => {
    const s = await db().song.findUnique({ where: { id: params.id } });
    if (!s) throw errors.notFound('Song');
    const removed = await db().userSong.deleteMany({ where: { userId: user.id, songId: s.id } });
    if (removed.count) await db().song.update({ where: { id: s.id }, data: { usageCount: { decrement: 1 } } });
    const fresh = await db().song.findUniqueOrThrow({ where: { id: s.id } });
    return summary(fresh, user.id, false);
  });

  route(
    app,
    {
      method: 'POST',
      url: '/v1/songs/:id/report',
      auth: 'user',
      tags: ['songs'],
      summary: 'Report wrong lyrics, a rights problem or inappropriate content',
      params: IdParams,
      body: z.object({ reason: z.enum(['wrong-lyrics', 'rights-removal', 'inappropriate']), details: z.string().max(2000).transform(cleanText).optional() }),
    },
    async ({ user, params, body }) => {
      const s = await visibleSong(params.id, user.id);
      if ((await hit(`songs:report:${user.id}`, 3600)) > 20) throw errors.rateLimited();
      await db().songReport.create({ data: { songId: s.id, userId: user.id, reason: body.reason, details: body.details ?? null } });
      await audit({ actorType: 'USER', actorId: user.id, actorLabel: user.email, action: 'song.reported', targetType: 'Song', targetId: s.id, after: { reason: body.reason } });
    },
  );
}
