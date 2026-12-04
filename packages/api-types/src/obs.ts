import { z } from 'zod';

/** OBS Studio plugin: sign-in approval, connections and releases (docs/API.md, section "obs"). */

export const ObsOs = z.enum(['windows', 'macos', 'linux']);
export type ObsOs = z.infer<typeof ObsOs>;

export const OBS_OS_NAMES: Record<ObsOs, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
export const obsOsName = (os: string): string => OBS_OS_NAMES[os as ObsOs] ?? os;

/** The oldest OBS Studio version the plugin supports (docs/OBS_COMPATIBILITY.md). */
export const MIN_OBS_VERSION = '32';

const ClientDetails = z.object({
  clientName: z.string(),
  os: z.string(),
  osVersion: z.string().nullable(),
  arch: z.string(),
  obsVersion: z.string(),
  pluginVersion: z.string(),
});

export const ObsConnection = ClientDetails.extend({
  id: z.string(),
  online: z.boolean(),
  latencyMs: z.number().nullable(),
  createdAt: z.string(),
  lastActiveAt: z.string(),
});
export type ObsConnection = z.infer<typeof ObsConnection>;

export const ObsConnections = z.object({ items: z.array(ObsConnection), limit: z.number().int() });
export type ObsConnections = z.infer<typeof ObsConnections>;

export const ObsAuthorization = ClientDetails.extend({
  status: z.enum(['pending', 'approved', 'denied', 'expired']),
  requestedAt: z.string(),
  expiresAt: z.string(),
});
export type ObsAuthorization = z.infer<typeof ObsAuthorization>;

export const ObsDecision = z.object({ status: z.enum(['approved', 'denied']) });
export type ObsDecision = z.infer<typeof ObsDecision>;

/** Semantic version, such as 1.2.3 or 1.2.3-beta.1 (same rule as the API). */
export const ObsVersion = z.string().max(40).regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,40})?$/, 'Use a version such as 1.2.3');

function isOfficialUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && (u.hostname === 'versefloo.com' || u.hostname.endsWith('.versefloo.com'));
  } catch {
    return false;
  }
}

/** A download. Links are limited to our own HTTPS domain here as well as in the API. */
export const ObsArtifact = z.object({
  os: ObsOs,
  arch: z.enum(['x64', 'arm64']),
  variant: z.string().max(40).optional(),
  url: z.string().max(500).refine(isOfficialUrl, 'Use an https:// link on versefloo.com'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Use the 64-character lowercase SHA-256 checksum'),
  sizeBytes: z.number().int().positive('Enter the file size'),
  signed: z.boolean(),
});
export type ObsArtifact = z.infer<typeof ObsArtifact>;

export const ObsRelease = z.object({
  version: z.string(),
  minObsVersion: z.string(),
  maxObsVersion: z.string().nullable(),
  notes: z.string(),
  knownIssues: z.string(),
  publishedAt: z.string().nullable(),
  artifacts: z.array(ObsArtifact),
});
export type ObsRelease = z.infer<typeof ObsRelease>;

export const ObsLatestRelease = z.object({ release: ObsRelease.nullable() });

/** "bcdf ghjk" → "BCDF-GHJK", or null if it cannot be a valid code (same rules as the API). */
export function formatObsCode(input: string): string | null {
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  return /^[BCDFGHJKLMNPQRSTVWXZ2-9]{8}$/.test(code) ? `${code.slice(0, 4)}-${code.slice(4)}` : null;
}

/* ───────────── admin ───────────── */

export const ObsSupport = z.enum(['SUPPORTED', 'DEPRECATED', 'DISABLED']);
export type ObsSupport = z.infer<typeof ObsSupport>;

export const ObsCount = z.object({ label: z.string(), count: z.number() });
export type ObsCount = z.infer<typeof ObsCount>;

export const ObsPolicy = z.object({ minimumPluginVersion: z.string().nullable(), notice: z.string().nullable() });
export type ObsPolicy = z.infer<typeof ObsPolicy>;

export const ObsAdminOverview = z.object({
  connections: z.number(),
  online: z.number(),
  averageLatencyMs: z.number().nullable(),
  pluginVersions: z.array(ObsCount),
  obsVersions: z.array(ObsCount),
  systems: z.array(ObsCount),
  errors24h: z.array(ObsCount),
  policy: ObsPolicy,
});
export type ObsAdminOverview = z.infer<typeof ObsAdminOverview>;

export const ObsAdminConnection = ObsConnection.extend({ userId: z.string(), church: z.string(), status: z.enum(['ACTIVE', 'REVOKED']), revokedReason: z.string().nullable() });
export type ObsAdminConnection = z.infer<typeof ObsAdminConnection>;
export const ObsAdminConnections = z.object({ items: z.array(ObsAdminConnection), total: z.number() });
export type ObsAdminConnections = z.infer<typeof ObsAdminConnections>;

export const ObsAdminEvent = z.object({
  id: z.string(),
  at: z.string(),
  kind: z.string(),
  code: z.string().nullable(),
  userId: z.string().nullable(),
  connectionId: z.string().nullable(),
  pluginVersion: z.string().nullable(),
  obsVersion: z.string().nullable(),
  os: z.string().nullable(),
});
export type ObsAdminEvent = z.infer<typeof ObsAdminEvent>;

export const ObsAdminRelease = ObsRelease.extend({ id: z.string(), support: ObsSupport, published: z.boolean(), createdAt: z.string(), updatedAt: z.string() });
export type ObsAdminRelease = z.infer<typeof ObsAdminRelease>;

export type ObsReleaseInput = Partial<Pick<ObsAdminRelease, 'version' | 'support' | 'published' | 'minObsVersion' | 'maxObsVersion' | 'notes' | 'knownIssues' | 'artifacts'>>;
