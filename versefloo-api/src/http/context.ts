import type { AdminRole } from '@prisma/client';

export type UserCtx = { id: string; email: string; sessionId: string; deviceId: string | null; pendingDevice: boolean };
export type AdminCtx = { id: string; email: string; name: string; role: AdminRole; sessionId: string; totpVerified: boolean };
/** An authorised OBS connection (Bearer token). It never grants access to customer routes. */
export type ObsCtx = { connectionId: string; userId: string; clientName: string; pluginVersion: string; accessExpiresAt: Date };

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
    user?: UserCtx;
    admin?: AdminCtx;
    obs?: ObsCtx;
  }
}
