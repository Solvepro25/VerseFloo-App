/** Fastify application: security plugins, OpenAPI 3.1 at /docs, error envelope, all modules. */
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import websocket from '@fastify/websocket';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { branding } from './config/branding.js';
import { env } from './config/env.js';
import { reportError } from './integrations/errors/index.js';
import { LocalStorage, storage } from './integrations/storage/index.js';
import { AppError, envelope } from './lib/errors.js';
import { loggerOptions } from './lib/logger.js';
import { ipLimit, isMemoryRedis, redis } from './lib/redis.js';
import { fieldErrors } from './http/route.js';
import './http/context.js';
import { accountRoutes } from './modules/account.js';
import { authRoutes } from './modules/auth.js';
import { bibleRoutes } from './modules/bibles.js';
import { billingRoutes } from './modules/billing.js';
import { dataRightsRoutes } from './modules/data-rights.js';
import { deviceRoutes } from './modules/devices.js';
import { obsRoutes } from './modules/obs/routes.js';
import { publicRoutes } from './modules/public.js';
import { songRoutes } from './modules/songs.js';
import { adminAuthRoutes } from './modules/admin/auth.js';
import { adminContentRoutes } from './modules/admin/content.js';
import { adminCustomerRoutes } from './modules/admin/customers.js';
import { adminObsRoutes } from './modules/admin/obs.js';
import { adminPlatformRoutes } from './modules/admin/platform.js';
import { adminPricingRoutes } from './modules/admin/pricing.js';
import { liveRoutes } from './live/ws.js';
import './jobs/processors.js';

export async function buildApp(): Promise<FastifyInstance> {
  const e = env();
  const app = Fastify({
    logger: loggerOptions(),
    trustProxy: e.TRUST_PROXY,
    genReqId: (req) => {
      const h = req.headers['x-request-id'];
      return typeof h === 'string' && /^[\w-]{8,64}$/.test(h) ? h : randomUUID();
    },
    bodyLimit: 1024 * 1024,
    ajv: { customOptions: { strict: false } },
  });

  // Validation is done with Zod in the route helper; JSON schemas exist only for the OpenAPI document.
  app.setValidatorCompiler(() => (data) => ({ value: data }));
  app.setSerializerCompiler(() => (data) => JSON.stringify(data));

  // keep the raw body for webhook signature verification
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body: Buffer, done) => {
    req.rawBody = body;
    if (body.length === 0) return done(null, {});
    try {
      done(null, JSON.parse(body.toString('utf8')));
    } catch {
      const err = new AppError('validation', 'Malformed JSON body');
      done(err, undefined);
    }
  });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'https:'] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  const allowed = new Set([...e.CORS_ALLOWED_ORIGINS, e.PUBLIC_APP_URL, e.PUBLIC_CUSTOMER_APP_URL, e.PUBLIC_ADMIN_URL]);
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || allowed.has(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id', 'X-Device-Id'],
    maxAge: 600,
  });
  await app.register(cookie, { hook: 'onRequest' });
  await app.register(rateLimit, {
    global: true,
    max: ipLimit(300),
    timeWindow: '1 minute',
    ...(isMemoryRedis() ? {} : { redis: redis(), nameSpace: 'vf-rl:' }),
    errorResponseBuilder: (_req, ctx) => {
      const err = new AppError('rate_limited', 'Too many requests. Please slow down.', { retryAfterSeconds: Math.ceil(ctx.ttl / 1000) });
      (err as AppError & { statusCode: number }).statusCode = 429;
      return err;
    },
  });
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
  await app.register(websocket, { options: { maxPayload: e.LIVE_MAX_FRAME_BYTES * 4 } });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: `${branding.product} API`, version: '1.0.0', description: `${branding.product} backend. Errors use { error: { code, message, details } }. Support: ${branding.supportEmail}` },
      servers: [{ url: e.API_URL }],
      components: {
        securitySchemes: {
          userSession: { type: 'apiKey', in: 'cookie', name: e.SESSION_COOKIE_NAME },
          obsToken: { type: 'http', scheme: 'bearer', description: 'Access token of an authorised OBS connection' },
          adminSession: { type: 'apiKey', in: 'cookie', name: e.ADMIN_SESSION_COOKIE_NAME },
        },
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs', uiConfig: { docExpansion: 'none', deepLinking: true } });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof AppError) return reply.code(err.status).send(envelope(err.code, err.message, err.details));
    if (err instanceof ZodError) return reply.code(422).send(envelope('validation', 'Invalid input', { fields: fieldErrors(err) }));
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.code(429).send(envelope('rate_limited', 'Too many requests. Please slow down.'));
    if (status && status >= 400 && status < 500) return reply.code(status).send(envelope(status === 413 ? 'validation' : 'bad_request', status === 413 ? 'Upload is too large.' : 'Bad request'));
    req.log.error({ err: { message: err.message, stack: err.stack } }, 'unhandled error');
    reportError(err, { route: req.routeOptions.url ?? 'unknown', requestId: req.id });
    return reply.code(500).send(envelope('internal', 'Something went wrong. Please try again.', { requestId: req.id }));
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send(envelope('not_found', `No route ${req.method} ${req.url.split('?')[0]}`)));
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    if (req.url.startsWith('/v1/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });

  app.get('/', { schema: { hide: true } }, async () => ({ name: `${branding.product} API`, docs: '/docs', health: '/v1/public/health' }));

  // signed downloads for local storage (development only; R2 uses presigned URLs)
  if (e.STORAGE_PROVIDER === 'local') {
    app.get('/v1/files', { schema: { hide: true } }, async (req, reply) => {
      const q = req.query as { key?: string; exp?: string; sig?: string };
      if (!q.key || !q.exp || !q.sig || !LocalStorage.verify(q.key, Number(q.exp), q.sig)) return reply.code(403).send(envelope('forbidden', 'Link expired or invalid'));
      const buf = await storage().get(q.key);
      reply.header('content-type', q.key.endsWith('.pdf') ? 'application/pdf' : q.key.endsWith('.zip') ? 'application/zip' : 'application/octet-stream');
      reply.header('content-disposition', `attachment; filename="${q.key.split('/').pop()}"`);
      return reply.send(buf);
    });
  }

  publicRoutes(app);
  authRoutes(app);
  deviceRoutes(app);
  accountRoutes(app);
  billingRoutes(app);
  bibleRoutes(app);
  songRoutes(app);
  dataRightsRoutes(app);
  liveRoutes(app);
  obsRoutes(app);
  adminAuthRoutes(app);
  adminCustomerRoutes(app);
  adminPricingRoutes(app);
  adminContentRoutes(app);
  adminPlatformRoutes(app);
  adminObsRoutes(app);

  return app;
}
