'use client';

/** Email awaiting a 6-digit code, kept for this tab only (never a secret). */
const KEY = 'vf-pending-email';
export function setPendingEmail(email: string, meta: Record<string, string> = {}) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ email, ...meta }));
  } catch {
    /* storage blocked: the confirm page falls back to asking again */
  }
}
export function getPending(): { email: string; intent?: string; plan?: string; next?: string } | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as { email: string }) : null;
  } catch {
    return null;
  }
}
export function clearPending() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
