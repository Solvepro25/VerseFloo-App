/**
 * Provider-independent object storage. Cloudflare R2 via the AWS SDK v3 S3 client + presigner in
 * production; a local directory in development/tests. Objects are private; downloads use short-lived
 * signed URLs. Namespaces separate receipts, exports, OG images and admin assets. Audio and
 * transcripts are never stored.
 */
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { hmac, randomToken, safeEqual } from '../../lib/crypto.js';
import type { ProviderHealth } from '../types.js';

export type Namespace = 'receipts' | 'exports' | 'og' | 'admin-assets' | 'bible-imports';

const LIMITS: Record<Namespace, { maxBytes: number; types: string[] }> = {
  receipts: { maxBytes: 2 * 1024 * 1024, types: ['application/pdf'] },
  exports: { maxBytes: 200 * 1024 * 1024, types: ['application/zip'] },
  og: { maxBytes: 5 * 1024 * 1024, types: ['image/png', 'image/jpeg', 'image/webp'] },
  'admin-assets': { maxBytes: 10 * 1024 * 1024, types: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'application/pdf'] },
  'bible-imports': { maxBytes: 50 * 1024 * 1024, types: ['application/json', 'application/zip'] },
};

/** Secure object name: namespace/owner/random.ext — never user-supplied paths. */
export function objectKey(ns: Namespace, ownerId: string, ext: string): string {
  const safeOwner = ownerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'system';
  return `${ns}/${safeOwner}/${Date.now()}-${randomToken(12)}.${ext.replace(/[^a-z0-9]/gi, '')}`;
}

export function checkUpload(ns: Namespace, contentType: string, size: number): void {
  const l = LIMITS[ns];
  if (!l.types.includes(contentType)) throw new Error(`Content type ${contentType} is not allowed in ${ns}`);
  if (size > l.maxBytes) throw new Error(`File is larger than ${Math.round(l.maxBytes / 1024 / 1024)} MB`);
}

export interface StorageProvider {
  readonly name: 'r2' | 'local';
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  signedUrl(key: string, ttlSeconds: number, downloadName?: string): Promise<string>;
  delete(key: string): Promise<void>;
  health(): Promise<ProviderHealth>;
}

class R2Storage implements StorageProvider {
  readonly name = 'r2' as const;
  private s3: S3Client;
  constructor(private bucket: string) {
    const e = env();
    this.s3 = new S3Client({
      region: 'auto',
      endpoint: e.R2_ENDPOINT || `https://${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: e.R2_ACCESS_KEY_ID, secretAccessKey: e.R2_SECRET_ACCESS_KEY },
    });
  }
  async put(key: string, body: Buffer, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }
  async get(key: string) {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) throw new Error('Empty object');
    return Buffer.from(bytes);
  }
  async signedUrl(key: string, ttlSeconds: number, downloadName?: string) {
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.bucket, Key: key, ...(downloadName ? { ResponseContentDisposition: `attachment; filename="${downloadName.replace(/"/g, '')}"` } : {}) }),
      { expiresIn: Math.min(ttlSeconds, 3600) },
    );
  }
  async delete(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
  async health(): Promise<ProviderHealth> {
    const t = performance.now();
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return { ok: true, state: 'healthy', latencyMs: Math.round(performance.now() - t), detail: 'R2 bucket reachable' };
    } catch (e) {
      return { ok: false, state: 'down', latencyMs: null, detail: e instanceof Error ? e.message : 'unreachable' };
    }
  }
}

/** Local filesystem storage for development/tests. Signed URLs are HMAC-signed links served by the API. */
export class LocalStorage implements StorageProvider {
  readonly name = 'local' as const;
  constructor(private dir: string) {}
  private file(key: string) {
    const p = path.resolve(this.dir, key);
    if (!p.startsWith(path.resolve(this.dir))) throw new Error('Invalid key');
    return p;
  }
  async put(key: string, body: Buffer, _contentType: string) {
    const f = this.file(key);
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, body);
  }
  async get(key: string) {
    return readFile(this.file(key));
  }
  async signedUrl(key: string, ttlSeconds: number) {
    const exp = Math.floor(Date.now() / 1000) + Math.min(ttlSeconds, 3600);
    const sig = hmac(`${key}:${exp}`);
    return `${env().API_URL}/v1/files?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`;
  }
  static verify(key: string, exp: number, sig: string): boolean {
    return exp > Date.now() / 1000 && safeEqual(hmac(`${key}:${exp}`), sig);
  }
  async delete(key: string) {
    await rm(this.file(key), { force: true });
  }
  async health(): Promise<ProviderHealth> {
    return { ok: true, state: 'degraded', latencyMs: 0, detail: 'Local storage (development only)' };
  }
}

let provider: StorageProvider | null = null;

export function storage(): StorageProvider {
  if (provider) return provider;
  const e = env();
  provider = e.STORAGE_PROVIDER === 'r2' ? new R2Storage(e.R2_BUCKET) : new LocalStorage(e.LOCAL_STORAGE_DIR);
  return provider;
}

export function setStorage(p: StorageProvider): void {
  provider = p;
}
