/** Plugin releases, which versions may connect, and the update check. Nothing is listed until an admin publishes it. */
import type { ObsReleaseMetadata } from '@prisma/client';
import { z } from 'zod';
import { compareVersions, isVersion, pluginSupport, type Support } from '../../domain/obs-releases.js';
import type { ObsCtx } from '../../http/context.js';
import { db } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { recordObsEvent, type ObsEvent } from './connections.js';
import { Arch, Os, Version } from './devices.js';

/** Downloads are only offered from our own HTTPS domain. */
function isOfficialUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && (u.hostname === 'versefloo.com' || u.hostname.endsWith('.versefloo.com'));
  } catch {
    return false;
  }
}

export const Artifact = z.object({
  os: Os,
  arch: Arch,
  /** For example "ubuntu-24.04": one Linux build does not fit every distribution. */
  variant: z.string().trim().max(40).optional(),
  url: z.string().max(500).refine(isOfficialUrl, 'Use an https:// link on versefloo.com'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Use the 64-character lowercase SHA-256 checksum'),
  sizeBytes: z.number().int().positive(),
  signed: z.boolean(),
});

export const ReleaseInput = z.object({
  version: Version,
  support: z.enum(['SUPPORTED', 'DEPRECATED', 'DISABLED']).default('SUPPORTED'),
  published: z.boolean().default(false),
  minObsVersion: Version,
  maxObsVersion: Version.nullable().default(null),
  notes: z.string().max(5000).default(''),
  knownIssues: z.string().max(5000).default(''),
  artifacts: z.array(Artifact).max(30).default([]),
});

export const PublicRelease = z.object({
  version: z.string(),
  minObsVersion: z.string(),
  maxObsVersion: z.string().nullable(),
  notes: z.string(),
  knownIssues: z.string(),
  publishedAt: z.string().nullable(),
  artifacts: z.array(Artifact),
});

const artifactsOf = (r: ObsReleaseMetadata) => z.array(Artifact).catch([]).parse(r.artifacts);

export const policy = async () => (await db().obsReleasePolicy.findUnique({ where: { id: 1 } })) ?? { minimumPluginVersion: null, notice: null };

async function rules() {
  const [p, releases] = await Promise.all([policy(), db().obsReleaseMetadata.findMany({ select: { version: true, support: true } })]);
  return { minimumVersion: p.minimumPluginVersion, releases };
}

const inObsRange = (r: Pick<ObsReleaseMetadata, 'minObsVersion' | 'maxObsVersion'>, obsVersion: string) =>
  compareVersions(obsVersion, r.minObsVersion) >= 0 && (!r.maxObsVersion || compareVersions(obsVersion, r.maxObsVersion) < 0);

export const LatestQuery = z.object({ os: Os.optional(), arch: Arch.optional(), obsVersion: Version.optional() });

/** Newest published, fully supported release that fits the query, with only the matching downloads. */
export async function latestRelease(q: z.infer<typeof LatestQuery>): Promise<z.infer<typeof PublicRelease> | null> {
  const [rows, r] = await Promise.all([db().obsReleaseMetadata.findMany({ where: { published: true, support: 'SUPPORTED' } }), rules()]);
  const matches = rows
    .filter((x) => pluginSupport(x.version, r) === 'supported' && (!q.obsVersion || inObsRange(x, q.obsVersion)))
    .map((x) => ({ row: x, artifacts: artifactsOf(x).filter((a) => (!q.os || a.os === q.os) && (!q.arch || a.arch === q.arch)) }))
    .filter((x) => x.artifacts.length > 0)
    .sort((a, b) => compareVersions(b.row.version, a.row.version));
  const best = matches[0];
  if (!best) return null;
  const { version, minObsVersion, maxObsVersion, notes, knownIssues, publishedAt } = best.row;
  return { version, minObsVersion, maxObsVersion, notes, knownIssues, publishedAt: publishedAt?.toISOString() ?? null, artifacts: best.artifacts };
}

export const CompatibilityQuery = z.object({ pluginVersion: z.string().max(40), obsVersion: Version, os: Os.optional(), arch: Arch.optional() });
export const Compatibility = z.object({
  support: z.enum(['supported', 'deprecated', 'disabled']),
  minimumPluginVersion: z.string().nullable(),
  notice: z.string().nullable(),
  /** null when this plugin version is not a listed release, so its OBS range is unknown */
  obsSupported: z.boolean().nullable(),
  latestVersion: z.string().nullable(),
  downloadPage: z.string(),
});

export async function compatibility(q: z.infer<typeof CompatibilityQuery>, downloadPage: string): Promise<z.infer<typeof Compatibility>> {
  const [p, r, own, latest] = await Promise.all([
    policy(),
    rules(),
    isVersion(q.pluginVersion) ? db().obsReleaseMetadata.findUnique({ where: { version: q.pluginVersion } }) : null,
    latestRelease({ obsVersion: q.obsVersion, os: q.os, arch: q.arch }),
  ]);
  return {
    support: pluginSupport(q.pluginVersion, r),
    minimumPluginVersion: p.minimumPluginVersion,
    notice: p.notice,
    obsSupported: own ? inObsRange(own, q.obsVersion) : null,
    latestVersion: latest?.version ?? null,
    downloadPage,
  };
}

/** Refuse disabled plugin versions, and record the refusal for support. Otherwise returns the support level. */
export async function assertPluginAllowed(pluginVersion: string, about: Pick<ObsEvent, 'obsVersion' | 'os' | 'userId' | 'connectionId'>): Promise<Support> {
  const support = pluginSupport(pluginVersion, await rules());
  if (support !== 'disabled') return support;
  const { obsVersion, os, userId, connectionId } = about;
  recordObsEvent({ kind: 'version_refused', code: 'plugin_version_unsupported', pluginVersion, ...(obsVersion ? { obsVersion } : {}), ...(os ? { os } : {}), ...(userId ? { userId } : {}), ...(connectionId ? { connectionId } : {}) });
  throw new AppError('plugin_version_unsupported', 'This version of the VerseFloo plugin is no longer supported. Download the latest version from versefloo.com.');
}

export const connectionSupport = (obs: ObsCtx): Promise<Support> => assertPluginAllowed(obs.pluginVersion, { userId: obs.userId, connectionId: obs.connectionId });
