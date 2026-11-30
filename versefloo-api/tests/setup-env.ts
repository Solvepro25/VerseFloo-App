/**
 * Test environment: mock providers, in-process Redis, and the test database from TEST_DATABASE_URL.
 * Integration suites are skipped when TEST_DATABASE_URL is not set (see tests/helpers.ts).
 */
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://invalid@localhost:1/none';
process.env.REDIS_URL = 'memory://';
process.env.APP_ENCRYPTION_KEY ??= 'a'.repeat(64);
process.env.SESSION_SECRET ??= 'test-session-secret-that-is-long-enough-123';
process.env.PUBLIC_APP_URL = 'http://localhost:3000';
process.env.PUBLIC_CUSTOMER_APP_URL = 'http://localhost:3001';
process.env.PUBLIC_ADMIN_URL = 'http://localhost:3002';
process.env.API_URL = 'http://localhost:4000';
process.env.CORS_ALLOWED_ORIGINS = 'http://localhost:3001,http://localhost:3002';
process.env.PAYSTACK_MODE = 'mock';
process.env.EMAIL_PROVIDER = 'mock';
process.env.STORAGE_PROVIDER = 'local';
process.env.LOCAL_STORAGE_DIR = '.data/test-storage';
process.env.STT_PRIMARY_PROVIDER = 'MOCK';
process.env.STT_FALLBACK_PROVIDER = 'MOCK';
process.env.LLM_PROVIDER = 'MOCK';
process.env.API_BIBLE_MODE = 'mock';
process.env.LIVE_RESUME_GRACE_SECONDS = '5';
process.env.RATE_LIMIT_SCALE = '100';
