'use client';

import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import type { AdminSession, Staff, StaffRole } from '@versefloo/api-types';
import { adminService, isDemo } from '@/services';
import { can, type Permission } from './permissions';

type SessionValue = { staff: Staff | null; role: StaffRole | undefined; loading: boolean; can: (p: Permission) => boolean };
const Ctx = createContext<SessionValue | null>(null);

/**
 * Staff session. The API owns authentication (httpOnly cookie); the client only asks /auth/me.
 * Demo mode: a demo Super Admin (or ?role=support / NEXT_PUBLIC_DEMO_ROLE=support) so the
 * role-aware sidebar can be reviewed.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const { data, isLoading } = useQuery<AdminSession>({ queryKey: ['me'], queryFn: adminService.me, staleTime: 5 * 60_000 });
  let staff = data?.staff ?? null;
  if (isDemo && staff && typeof window !== 'undefined') {
    const demoRole = new URLSearchParams(window.location.search).get('role') ?? sessionStorageGet('vf-admin-role') ?? process.env.NEXT_PUBLIC_DEMO_ROLE;
    if (demoRole === 'support' || demoRole === 'super') {
      sessionStorageSet('vf-admin-role', demoRole);
      staff = { ...staff, role: demoRole, ...(demoRole === 'support' ? { name: 'Tolu A.', initials: 'TA' } : {}) };
    }
  }
  const role = staff?.role;
  return <Ctx.Provider value={{ staff, role, loading: isLoading, can: (p) => can(role, p) }}>{children}</Ctx.Provider>;
}

function sessionStorageGet(k: string) {
  try {
    return sessionStorage.getItem(k);
  } catch {
    return null;
  }
}
function sessionStorageSet(k: string, v: string) {
  try {
    sessionStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}
