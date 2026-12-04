/**
 * Environment configuration. Every variable is validated with Zod at boot.
 * Production boot fails if a required provider is in mock mode or still has a placeholder value.
 */
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');
const mode = z.enum(['live', 'mock']).default('mock');
const csv = z
  .string()
  .default('')
  .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean));

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.string().min(1),
  /** redis://… in every real deployment. "memory://" uses an in-process fake (development and test only). */
  REDIS_URL: z.string().min(1),

  /** 32-byte key, base64 or hex. Encrypts provider keys, TOTP secrets, payment authorisations. */
  APP_ENCRYPTION_KEY: z.string().min(32),
  /** Secret for HMACs (OTP hashes, CSRF tokens). At least 32 characters. */
  SESSION_SECRET: z.string().min(32),

  PUBLIC_APP_URL: z.string().url().default('https://versefloo.com'),
  PUBLIC_CUSTOMER_APP_URL: z.string().url().default('https://app.versefloo.com'),
  PUBLIC_ADMIN_URL: z.string().url().default('https://admin.versefloo.com'),
  API_URL: z.string().url().default('https://api.versefloo.com'),
  CORS_ALLOWED_ORIGINS: csv,
  /** Cookie domain, e.g. ".versefloo.com". Empty = host-only cookie (local development). */
  COOKIE_DOMAIN: z.string().default(''),
  SESSION_COOKIE_NAME: z.string().default('vf_session'),
  ADMIN_SESSION_COOKIE_NAME: z.string().default('vf_admin_session'),
  TRUST_PROXY: bool,

  // Paystack
  PAYSTACK_MODE: mode,
  PAYSTACK_SECRET_KEY: z.string().default(''),
  PAYSTACK_PUBLIC_KEY: z.string().default(''),
  /** Paystack signs webhooks with the secret key; set this only if you use a different signing secret. */
  PAYSTACK_WEBHOOK_SECRET: z.string().default(''),
  PAYSTACK_BASE_URL: z.string().url().default('https://api.paystack.co'),
  PAYSTACK_PLAN_CODE_STARTER_MONTHLY: z.string().default(''),
  PAYSTACK_PLAN_CODE_STARTER_ANNUAL: z.string().default(''),
  PAYSTACK_PLAN_CODE_GROWTH_MONTHLY: z.string().default(''),
  PAYSTACK_PLAN_CODE_GROWTH_ANNUAL: z.string().default(''),
  PAYSTACK_PLAN_CODE_MINISTRY_MONTHLY: z.string().default(''),
  PAYSTACK_PLAN_CODE_MINISTRY_ANNUAL: z.string().default(''),

  // Email (Resend)
  EMAIL_PROVIDER: z.enum(['resend', 'mock']).default('mock'),
  RESEND_API_KEY: z.string().default(''),
  EMAIL_FROM: z.string().default('VerseFloo <no-reply@versefloo.com>'),
  SUPPORT_REPLY_TO: z.string().email().default('support@versefloo.com'),

  // Storage (Cloudflare R2, S3 API)
  STORAGE_PROVIDER: z.enum(['r2', 'local']).default('local'),
  R2_ACCOUNT_ID: z.string().default(''),
  R2_ACCESS_KEY_ID: z.string().default(''),
  R2_SECRET_ACCESS_KEY: z.string().default(''),
  R2_BUCKET: z.string().default(''),
  R2_ENDPOINT: z.string().default(''),
  R2_PUBLIC_ASSET_URL: z.string().default(''),
  LOCAL_STORAGE_DIR: z.string().default('.data/storage'),

  // Speech and reasoning
  STT_PRIMARY_PROVIDER: z.enum(['GEMINI', 'DEEPGRAM', 'MOCK']).default('GEMINI'),
  STT_FALLBACK_PROVIDER: z.enum(['GEMINI', 'DEEPGRAM', 'MOCK', 'NONE']).default('DEEPGRAM'),
  /** MOCK speech only (never production): lines separated by '|', one emitted every 5 audio frames. For end-to-end tests. */
  STT_MOCK_SCRIPT: z.string().max(2000).default(''),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_TRANSCRIBE_MODEL: z.string().default(''),
  GEMINI_LIVE_URL: z
    .string()
    .url()
    .default('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'),
  DEEPGRAM_API_KEY: z.string().default(''),
  DEEPGRAM_MODEL_ID: z.string().default(''),
  DEEPGRAM_LIVE_URL: z.string().url().default('wss://api.deepgram.com/v1/listen'),
  LLM_PROVIDER: z.enum(['ANTHROPIC', 'MOCK']).default('ANTHROPIC'),
  ANTHROPIC_API_KEY: z.string().default(''),
  ANTHROPIC_MODEL_ID: z.string().default(''),
  /** Server-side refusal fallback (beta). Disable if your model or platform rejects it. */
  ANTHROPIC_SERVER_FALLBACK: bool,
  LIVE_SAMPLE_RATE: z.coerce.number().int().min(8000).max(48000).default(16000),
  LIVE_MAX_FRAME_BYTES: z.coerce.number().int().default(64 * 1024),
  LIVE_MAX_SESSION_HOURS: z.coerce.number().int().min(1).max(24).default(6),
  LIVE_IDLE_TIMEOUT_SECONDS: z.coerce.number().int().min(10).default(300),
  LIVE_RESUME_GRACE_SECONDS: z.coerce.number().int().min(5).default(45),

  // OBS Studio
  OBS_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(50).default(5),
  OBS_ACCESS_TOKEN_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  OBS_REFRESH_TOKEN_DAYS: z.coerce.number().int().min(1).max(365).default(90),

  // Bible
  API_BIBLE_MODE: mode,
  API_BIBLE_KEY: z.string().default(''),
  API_BIBLE_BASE_URL: z.string().url().default('https://rest.api.bible/v1'),
  BIBLE_IMPORT_DIR: z.string().default('.data/bible-imports'),

  // Sentry
  SENTRY_DSN: z.string().default(''),
  SENTRY_ENVIRONMENT: z.string().default(''),
  SENTRY_RELEASE: z.string().default(''),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),

  SEED_DEMO: bool,
  /** Multiplies per-IP rate limits (tests run every request from 127.0.0.1). Must be 1 in production. */
  RATE_LIMIT_SCALE: z.coerce.number().int().min(1).max(1000).default(1),
  /** Bootstrap the first Super Admin (CLI only). */
  ADMIN_BOOTSTRAP_EMAIL: z.string().default(''),
  ADMIN_BOOTSTRAP_NAME: z.string().default(''),
});

export type Env = z.infer<typeof EnvSchema>;

const PLACEHOLDER = /^(|changeme|change-me|placeholder|todo|xxx+|your[-_ ].*|<.*>|sk_test_x+|re_x+)$/i;

/** Returns the list of problems that make this configuration unsafe for production. */
export function productionProblems(env: Env): string[] {
  const p: string[] = [];
  const need = (name: keyof Env, why: string) => {
    const v = String(env[name] ?? '');
    if (PLACEHOLDER.test(v.trim())) p.push(`${name} is missing or a placeholder (${why})`);
  };
  if (env.REDIS_URL.startsWith('memory://')) p.push('REDIS_URL=memory:// is for development and tests only');
  if (/changeme|placeholder|example/i.test(env.APP_ENCRYPTION_KEY)) p.push('APP_ENCRYPTION_KEY is a placeholder');
  if (/changeme|placeholder|example/i.test(env.SESSION_SECRET)) p.push('SESSION_SECRET is a placeholder');
  if (env.PAYSTACK_MODE !== 'live') p.push('PAYSTACK_MODE must be live');
  need('PAYSTACK_SECRET_KEY', 'payments');
  if (env.PAYSTACK_SECRET_KEY.startsWith('sk_test_')) p.push('PAYSTACK_SECRET_KEY is a test key');
  if (env.EMAIL_PROVIDER !== 'resend') p.push('EMAIL_PROVIDER must be resend');
  need('RESEND_API_KEY', 'email');
  if (env.STORAGE_PROVIDER !== 'r2') p.push('STORAGE_PROVIDER must be r2');
  need('R2_ACCESS_KEY_ID', 'storage');
  need('R2_SECRET_ACCESS_KEY', 'storage');
  need('R2_BUCKET', 'storage');
  need('R2_ENDPOINT', 'storage');
  if (env.STT_PRIMARY_PROVIDER === 'MOCK' || env.STT_FALLBACK_PROVIDER === 'MOCK') p.push('speech providers must not be MOCK');
  if (env.STT_PRIMARY_PROVIDER === 'GEMINI' || env.STT_FALLBACK_PROVIDER === 'GEMINI') {
    need('GEMINI_API_KEY', 'speech');
    need('GEMINI_TRANSCRIBE_MODEL', 'speech');
  }
  if (env.STT_PRIMARY_PROVIDER === 'DEEPGRAM' || env.STT_FALLBACK_PROVIDER === 'DEEPGRAM') {
    need('DEEPGRAM_API_KEY', 'speech fallback');
    need('DEEPGRAM_MODEL_ID', 'speech fallback');
  }
  if (env.LLM_PROVIDER !== 'ANTHROPIC') p.push('LLM_PROVIDER must be ANTHROPIC');
  need('ANTHROPIC_API_KEY', 'reasoning');
  need('ANTHROPIC_MODEL_ID', 'reasoning');
  if (env.API_BIBLE_MODE !== 'live') p.push('API_BIBLE_MODE must be live');
  need('API_BIBLE_KEY', 'licensed Bible translations');
  if (env.CORS_ALLOWED_ORIGINS.length === 0) p.push('CORS_ALLOWED_ORIGINS is empty');
  if (env.SEED_DEMO) p.push('SEED_DEMO must be false in production');
  if (env.RATE_LIMIT_SCALE !== 1) p.push('RATE_LIMIT_SCALE must be 1 in production');
  return p;
}

let cached: Env | null = null;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    const problems = productionProblems(env);
    if (problems.length) throw new Error(`Refusing to start in production:\n - ${problems.join('\n - ')}`);
  }
  return env;
}

export function env(): Env {
  if (!cached) cached = loadEnv();
  return cached;
}

/** For tests: replace the cached environment. */
export function setEnvForTests(next: Partial<Env>): Env {
  cached = { ...env(), ...next };
  return cached;
}
