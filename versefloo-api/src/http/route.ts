/**
 * Typed route helper. Each route declares Zod schemas for body/query/params/response; they drive
 * validation, the OpenAPI 3.1 document (/docs) and the response contract. Auth and RBAC are
 * declared per route and enforced here, server-side, on every request.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z, type ZodType } from 'zod';
import { can, type Permission } from '../domain/permissions.js';
import { AppError, errors } from '../lib/errors.js';
import { safeEqual } from '../lib/crypto.js';
import { COOKIES } from './cookies.js';
import { resolveAdmin, resolveUser } from './sessions.js';
import { ipLimit } from '../lib/redis.js';
import type { AdminCtx, ObsCtx, UserCtx } from './context.js';
import { resolveObs } from '../modules/obs/auth.js';

export type RouteAuth =
  | 'public'
  /** signed-in customer on their active device */
  | 'user'
  /** signed-in customer, including a not-yet-switched device (device-switch routes only) */
  | 'user-any-device'
  /** authorised OBS connection (Authorization: Bearer); cookies are ignored, so no CSRF check applies */
  | 'obs'
  /** staff session before the TOTP step / enrolment */
  | 'admin-pending'
  | { admin: Permission | 'any' };

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type RouteDef<B extends ZodType, Q extends ZodType, P extends ZodType, R extends ZodType> = {
  method: Method;
  url: string;
  auth: RouteAuth;
  tags: string[];
  summary: string;
  body?: B;
  query?: Q;
  params?: P;
  response?: R;
  status?: number;
  /** Disable CSRF (only for routes not authenticated by cookies, e.g. webhooks). */
  csrf?: boolean;
  rateLimit?: { max: number; timeWindow: string | number };
};

export type Ctx<B, Q, P> = { req: FastifyRequest; reply: FastifyReply; body: B; query: Q; params: P; user: UserCtx; admin: AdminCtx; obs: ObsCtx };

const toJson = (s: ZodType | undefined) => {
  if (!s) return undefined;
  try {
    const j = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
    delete j.$schema;
    return j;
  } catch {
    return {};
  }
};

export function fieldErrors(e: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const i of e.issues) {
    const k = i.path.join('.') || '_';
    if (!fields[k]) fields[k] = i.message;
  }
  return fields;
}

function parse<T extends ZodType>(schema: T | undefined, data: unknown, part: string): z.output<T> {
  if (!schema) return undefined as z.output<T>;
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields = fieldErrors(r.error);
    const first = Object.values(fields)[0] ?? 'Invalid input';
    throw errors.validation(part === 'body' ? first : `Invalid ${part}: ${first}`, fields);
  }
  return r.data;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function checkCsrf(req: FastifyRequest, cookieName: string) {
  const cookie = req.cookies[cookieName];
  const header = req.headers['x-csrf-token'];
  if (!cookie || typeof header !== 'string' || !safeEqual(cookie, header)) {
    throw new AppError('csrf', 'Security check failed. Refresh the page and try again.');
  }
}

export function route<B extends ZodType = ZodType, Q extends ZodType = ZodType, P extends ZodType = ZodType, R extends ZodType = ZodType>(
  app: FastifyInstance,
  def: RouteDef<B, Q, P, R>,
  handler: (ctx: Ctx<z.output<B>, z.output<Q>, z.output<P>>) => Promise<z.input<R> | void | undefined>,
) {
  const security =
    def.auth === 'public' ? [] : def.auth === 'obs' ? [{ obsToken: [] }] : typeof def.auth === 'object' || def.auth === 'admin-pending' ? [{ adminSession: [] }] : [{ userSession: [] }];
  app.route({
    method: def.method,
    url: def.url,
    schema: {
      tags: def.tags,
      summary: def.summary,
      ...(def.body ? { body: toJson(def.body) } : {}),
      ...(def.query ? { querystring: toJson(def.query) } : {}),
      ...(def.params ? { params: toJson(def.params) } : {}),
      response: def.response ? { [def.status ?? 200]: toJson(def.response) } : { [def.status ?? 204]: { type: 'null', description: 'No content' } },
      security,
    },
    config: def.rateLimit ? { rateLimit: { ...def.rateLimit, max: ipLimit(def.rateLimit.max) } } : {},
    handler: async (req, reply) => {
      let user: UserCtx | undefined;
      let admin: AdminCtx | undefined;
      let obs: ObsCtx | undefined;
      const a = def.auth;
      if (a === 'user' || a === 'user-any-device') {
        user = (await resolveUser(req)) ?? undefined;
        if (!user) throw errors.unauthenticated();
        if (a === 'user' && user.pendingDevice) throw new AppError('device_switch_required', 'This device is not your active device. Switch devices to continue.');
        if (MUTATING.has(def.method) && def.csrf !== false) checkCsrf(req, COOKIES.csrf());
        req.user = user;
      } else if (a === 'obs') {
        obs = (await resolveObs(req.headers.authorization)) ?? undefined;
        if (!obs) throw errors.unauthenticated('This OBS connection is not signed in.');
        req.obs = obs;
      } else if (a === 'admin-pending' || typeof a === 'object') {
        admin = (await resolveAdmin(req)) ?? undefined;
        if (!admin) throw errors.unauthenticated('Please sign in to the admin console.');
        if (typeof a === 'object') {
          if (!admin.totpVerified) throw new AppError('forbidden', 'Finish two-step verification first.');
          if (a.admin !== 'any' && !can(admin.role, a.admin)) throw errors.forbidden();
        }
        if (MUTATING.has(def.method) && def.csrf !== false) checkCsrf(req, COOKIES.adminCsrf());
        req.admin = admin;
      }
      const body = parse(def.body, req.body ?? {}, 'body');
      const query = parse(def.query, req.query ?? {}, 'query');
      const params = parse(def.params, req.params ?? {}, 'params');
      const out = await handler({ req, reply, body, query, params, user: user as UserCtx, admin: admin as AdminCtx, obs: obs as ObsCtx });
      if (reply.sent) return reply;
      if (out === undefined) return reply.code(def.status ?? 204).send();
      const value = def.response ? def.response.parse(out) : out;
      return reply.code(def.status ?? 200).send(value);
    },
  });
}

/** Common param schemas. */
export const IdParams = z.object({ id: z.string().min(1).max(64) });
