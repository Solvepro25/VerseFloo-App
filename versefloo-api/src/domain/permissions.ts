/**
 * Admin role matrix, mirrored from the admin frontend (apps/admin/lib/permissions.ts, design
 * screen 66) and enforced here on every admin route.
 *   both roles  view customers and payments · reset device, extend, grant hours · moderate songs ·
 *               support inbox · system health · view and revoke OBS connections
 *   super only  pricing and plans · coverage · provider keys and Bible sources · payment override ·
 *               OBS plugin versions · legal pages and SEO · languages · admin team · audit log · suspend / trials
 * SUPPORT can never change prices or payment amounts.
 */
export type Role = 'SUPER' | 'SUPPORT';

export type Permission =
  | 'customers.view'
  | 'customers.act'
  | 'customers.suspend'
  | 'payments.view'
  | 'payments.reverify'
  | 'payments.override'
  | 'support.view'
  | 'support.reply'
  | 'songs.moderate'
  | 'pricing.manage'
  | 'content.sources'
  | 'platform.providers'
  | 'platform.languages'
  | 'legal.manage'
  | 'seo.manage'
  | 'team.manage'
  | 'audit.view'
  | 'health.view'
  | 'jobs.view'
  | 'obs.view'
  | 'obs.revoke'
  | 'obs.manage';

const SUPPORT: ReadonlySet<Permission> = new Set<Permission>([
  'customers.view',
  'customers.act',
  'payments.view',
  'payments.reverify',
  'support.view',
  'support.reply',
  'songs.moderate',
  'health.view',
  'obs.view',
  'obs.revoke',
]);

export function can(role: Role | null | undefined, p: Permission): boolean {
  if (!role) return false;
  if (role === 'SUPER') return true;
  return SUPPORT.has(p);
}

/** Customer actions that need more than `customers.act`. */
export function permissionForCustomerAction(type: string): Permission {
  return ['suspend', 'unsuspend', 'grant-trial', 'end-trial'].includes(type) ? 'customers.suspend' : 'customers.act';
}

/** Never remove or demote the last active SUPER admin. */
export function wouldRemoveLastSuper(activeSupers: number, targetIsActiveSuper: boolean, change: 'demote' | 'disable'): boolean {
  void change;
  return targetIsActiveSuper && activeSupers <= 1;
}
