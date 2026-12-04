import type { StaffRole } from '@versefloo/api-types';

/**
 * Role matrix from the design (Admin team, screen 66):
 *   both roles  view customers and payments · reset device, extend, grant hours · moderate songs ·
 *               view and revoke OBS connections (DECISIONS D26)
 *   super only  pricing and plans · provider keys and Bible sources · payment override ·
 *               legal pages and SEO · admin team
 */
export type Permission =
  | 'customers.view'
  | 'customers.act'
  | 'customers.suspend'
  | 'payments.view'
  | 'payments.override'
  | 'support.view'
  | 'songs.moderate'
  | 'pricing.manage'
  | 'content.sources'
  | 'platform.providers'
  | 'legal.manage'
  | 'team.manage'
  | 'audit.view'
  | 'health.view'
  | 'obs.view'
  | 'obs.revoke'
  | 'obs.manage';

const SUPPORT: Permission[] = ['customers.view', 'customers.act', 'payments.view', 'support.view', 'songs.moderate', 'health.view', 'obs.view', 'obs.revoke'];

export function can(role: StaffRole | undefined, p: Permission): boolean {
  if (!role) return false;
  if (role === 'super') return true;
  return SUPPORT.includes(p);
}

/** Route → permission (also enforced by middleware via the role cookie hint and by the API). */
export const routePermission: Array<[RegExp, Permission]> = [
  [/^\/overview/, 'customers.view'],
  [/^\/users/, 'customers.view'],
  [/^\/payments\/override/, 'payments.override'],
  [/^\/payments/, 'payments.view'],
  [/^\/support/, 'support.view'],
  [/^\/plans/, 'pricing.manage'],
  [/^\/coverage/, 'pricing.manage'],
  [/^\/bible-translations/, 'content.sources'],
  [/^\/bible-source/, 'content.sources'],
  [/^\/songs/, 'songs.moderate'],
  [/^\/takedowns/, 'songs.moderate'],
  [/^\/seo/, 'legal.manage'],
  [/^\/legal/, 'legal.manage'],
  [/^\/ai-providers/, 'platform.providers'],
  [/^\/languages/, 'platform.providers'],
  [/^\/health/, 'health.view'],
  [/^\/audit-log/, 'audit.view'],
  [/^\/team/, 'team.manage'],
  [/^\/obs/, 'obs.view'],
];

export function permissionFor(pathname: string): Permission | null {
  return routePermission.find(([r]) => r.test(pathname))?.[1] ?? null;
}
