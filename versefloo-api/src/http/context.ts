import type { AdminRole } from '@prisma/client';

export type UserCtx = { id: string; email: string; sessionId: string; deviceId: string | null; pendingDevice: boolean };
export type AdminCtx = { id: string; email: string; name: string; role: AdminRole; sessionId: string; totpVerified: boolean };

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
    user?: UserCtx;
    admin?: AdminCtx;
  }
}
