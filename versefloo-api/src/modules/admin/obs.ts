/** Admin: OBS Studio connections, diagnostics, and (SUPER only) plugin versions and releases. */
import { Prisma, type ObsReleaseMetadata } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { compareVersions } from '../../domain/obs-releases.js';
import { IdParams, route } from '../../http/route.js';
import { db } from '../../lib/db.js';
import { errors } from '../../lib/errors.js';
import { ConnectionView, connectionViews, revokeConnections } from '../obs/connections.js';
import { Version } from '../obs/devices.js';
import { Artifact, policy, ReleaseInput } from '../obs/releases.js';
import { adminAudit } from './common.js';

const tags = ['admin'];
const Count = z.object({ label: z.string(), count: z.number() });
const ReleaseView = ReleaseInput.extend({ id: z.string(), publishedAt: z.string().nullable(), createdAt: z.string(), updatedAt: z.string() });
const PolicyInput = z.object({ minimumPluginVersion: Version.nullable(), notice: z.string().trim().max(500).nullable() });
const ConnectionRow = ConnectionView.extend({ userId: z.string(), church: z.string(), status: z.enum(['ACTIVE', 'REVOKED']), revokedReason: z.string().nullable() });

function releaseView(r: ObsReleaseMetadata): z.infer<typeof ReleaseView> {
  return {
    id: r.id,
    version: r.version,
    support: r.support,
    published: r.published,
    minObsVersion: r.minObsVersion,
    maxObsVersion: r.maxObsVersion,
    notes: r.notes,
    knownIssues: r.knownIssues,
    artifacts: z.array(Artifact).catch([]).parse(r.artifacts),
    publishedAt: r.publishedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function assertRange(min: string, max: string | null) {
  if (max && compareVersions(max, min) <= 0) throw errors.validation('The OBS upper limit must be higher than the minimum.', { maxObsVersion: 'Must be higher than the minimum' });
}

export function adminObsRoutes(app: FastifyInstance) {
  route(
    app,
    {
      method: 'GET',
      url: '/v1/admin/obs/overview',
      auth: { admin: 'obs.view' },
      tags,
      summary: 'OBS connections, versions, latency and recent errors',
      response: z.object({
        connections: z.number(),
        online: z.number(),
        averageLatencyMs: z.number().nullable(),
        pluginVersions: z.array(Count),
        obsVersions: z.array(Count),
        systems: z.array(Count),
        errors24h: z.array(Count),
        policy: PolicyInput,
      }),
    },
    async () => {
      const active = { status: 'ACTIVE' as const };
      const [rows, plugin, obs, os, failures, latency, p] = await Promise.all([
        db().obsConnection.findMany({ where: { ...active, lastActiveAt: { gt: new Date(Date.now() - 10 * 60_000) } } }),
        db().obsConnection.groupBy({ by: ['pluginVersion'], where: active, _count: true }),
        db().obsConnection.groupBy({ by: ['obsVersion'], where: active, _count: true }),
        db().obsConnection.groupBy({ by: ['os'], where: active, _count: true }),
        db().obsAuditEvent.groupBy({ by: ['kind', 'code'], where: { at: { gt: new Date(Date.now() - 86_400_000) }, kind: { in: ['auth_failed', 'version_refused', 'connect_failed'] } }, _count: true }),
        db().obsConnection.aggregate({ where: active, _avg: { latencyMs: true } }),
        policy(),
      ]);
      const sort = (xs: Array<z.infer<typeof Count>>) => xs.sort((a, b) => b.count - a.count);
      return {
        connections: await db().obsConnection.count({ where: active }),
        online: (await connectionViews(rows)).filter((c) => c.online).length,
        averageLatencyMs: latency._avg.latencyMs === null ? null : Math.round(latency._avg.latencyMs),
        pluginVersions: sort(plugin.map((x) => ({ label: x.pluginVersion, count: x._count }))),
        obsVersions: sort(obs.map((x) => ({ label: x.obsVersion, count: x._count }))),
        systems: sort(os.map((x) => ({ label: x.os, count: x._count }))),
        errors24h: sort(failures.map((x) => ({ label: x.code ? `${x.kind}: ${x.code}` : x.kind, count: x._count }))),
        policy: { minimumPluginVersion: p.minimumPluginVersion, notice: p.notice },
      };
    },
  );

  route(
    app,
    {
      method: 'GET',
      url: '/v1/admin/obs/connections',
      auth: { admin: 'obs.view' },
      tags,
      summary: 'OBS connections, newest activity first',
      query: z.object({ userId: z.string().max(64).optional(), status: z.enum(['ACTIVE', 'REVOKED']).default('ACTIVE'), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50) }),
      response: z.object({ items: z.array(ConnectionRow), total: z.number() }),
    },
    async ({ query }) => {
      const where = { status: query.status, ...(query.userId ? { userId: query.userId } : {}) };
      const [rows, total] = await Promise.all([
        db().obsConnection.findMany({ where, include: { user: { select: { churchName: true } } }, orderBy: { lastActiveAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
        db().obsConnection.count({ where }),
      ]);
      const views = await connectionViews(rows);
      return { total, items: rows.map((r, i) => ({ ...views[i]!, userId: r.userId, church: r.user.churchName, status: r.status, revokedReason: r.revokedReason })) };
    },
  );

  route(
    app,
    { method: 'POST', url: '/v1/admin/obs/connections/:id/revoke', auth: { admin: 'obs.revoke' }, tags, summary: 'Revoke a compromised OBS connection', params: IdParams, body: z.object({ reason: z.string().trim().min(5, 'Give a reason (5 characters or more)').max(200) }) },
    async ({ admin, params, body }) => {
      const n = await revokeConnections({ id: params.id }, `admin: ${body.reason}`, { actorType: 'ADMIN', actorId: admin.id, actorLabel: admin.email });
      if (n === 0) throw errors.notFound('Active OBS connection');
    },
  );

  route(
    app,
    {
      method: 'GET',
      url: '/v1/admin/obs/events',
      auth: { admin: 'obs.view' },
      tags,
      summary: 'Recent OBS connection events and errors',
      query: z.object({ userId: z.string().max(64).optional(), kind: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }),
      response: z.object({ items: z.array(z.object({ id: z.string(), at: z.string(), kind: z.string(), code: z.string().nullable(), userId: z.string().nullable(), connectionId: z.string().nullable(), pluginVersion: z.string().nullable(), obsVersion: z.string().nullable(), os: z.string().nullable() })) }),
    },
    async ({ query }) => {
      const rows = await db().obsAuditEvent.findMany({ where: { ...(query.userId ? { userId: query.userId } : {}), ...(query.kind ? { kind: query.kind } : {}) }, orderBy: { at: 'desc' }, take: query.limit });
      return { items: rows.map((r) => ({ ...r, at: r.at.toISOString() })) };
    },
  );

  /* versions and releases: anyone with obs.view can read them, only SUPER can change them */
  route(app, { method: 'GET', url: '/v1/admin/obs/releases', auth: { admin: 'obs.view' }, tags, summary: 'All plugin releases, including drafts', response: z.object({ items: z.array(ReleaseView) }) }, async () => {
    const rows = await db().obsReleaseMetadata.findMany();
    return { items: rows.sort((a, b) => compareVersions(b.version, a.version)).map(releaseView) };
  });

  route(app, { method: 'POST', url: '/v1/admin/obs/releases', auth: { admin: 'obs.manage' }, tags, summary: 'Add a plugin release', body: ReleaseInput, response: ReleaseView, status: 201 }, async ({ admin, req, body }) => {
    assertRange(body.minObsVersion, body.maxObsVersion);
    try {
      const row = await db().$transaction(async (tx) => {
        const created = await tx.obsReleaseMetadata.create({ data: { ...body, publishedAt: body.published ? new Date() : null } });
        await adminAudit(admin, req, 'obs.release_created', 'ObsReleaseMetadata', created.id, null, body, tx);
        return created;
      });
      return releaseView(row);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw errors.conflict(`Version ${body.version} already exists.`);
      throw e;
    }
  });

  // no defaults here: a missing field must stay unchanged
  const ReleasePatch = z.object({
    support: z.enum(['SUPPORTED', 'DEPRECATED', 'DISABLED']).optional(),
    published: z.boolean().optional(),
    minObsVersion: Version.optional(),
    maxObsVersion: Version.nullable().optional(),
    notes: z.string().max(5000).optional(),
    knownIssues: z.string().max(5000).optional(),
    artifacts: z.array(Artifact).max(30).optional(),
  });

  route(app, { method: 'PATCH', url: '/v1/admin/obs/releases/:id', auth: { admin: 'obs.manage' }, tags, summary: 'Edit, publish, deprecate or disable a release', params: IdParams, body: ReleasePatch, response: ReleaseView }, async ({ admin, req, params, body }) => {
    const before = await db().obsReleaseMetadata.findUnique({ where: { id: params.id } });
    if (!before) throw errors.notFound('Release');
    assertRange(body.minObsVersion ?? before.minObsVersion, body.maxObsVersion === undefined ? before.maxObsVersion : body.maxObsVersion);
    const data = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) as Prisma.ObsReleaseMetadataUpdateInput;
    if (body.published && !before.publishedAt) data.publishedAt = new Date();
    const row = await db().$transaction(async (tx) => {
      const updated = await tx.obsReleaseMetadata.update({ where: { id: before.id }, data });
      await adminAudit(admin, req, 'obs.release_updated', 'ObsReleaseMetadata', before.id, releaseView(before), releaseView(updated), tx);
      return updated;
    });
    return releaseView(row);
  });

  route(app, { method: 'PUT', url: '/v1/admin/obs/policy', auth: { admin: 'obs.manage' }, tags, summary: 'Set the minimum plugin version and the compatibility notice', body: PolicyInput, response: PolicyInput }, async ({ admin, req, body }) => {
    const before = await policy();
    const data = { minimumPluginVersion: body.minimumPluginVersion, notice: body.notice || null };
    await db().$transaction(async (tx) => {
      await tx.obsReleasePolicy.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
      await adminAudit(admin, req, 'obs.policy_updated', 'ObsReleasePolicy', '1', { minimumPluginVersion: before.minimumPluginVersion, notice: before.notice }, data, tx);
    });
    return data;
  });
}
