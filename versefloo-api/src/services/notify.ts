/** Sends transactional email; failures are logged and recorded as system errors (never silently treated as delivered). */
import { emailProvider } from '../integrations/email/index.js';
import type { Email } from '../integrations/email/templates.js';
import { reportError } from '../integrations/errors/index.js';
import { recordSystemError } from './system.js';

export async function sendEmail(to: string, email: Email, tag: string, opts: { throwOnError?: boolean } = {}): Promise<boolean> {
  try {
    await emailProvider().send({ ...email, to, tag });
    return true;
  } catch (e) {
    reportError(e, { area: 'email', tag });
    await recordSystemError('email', tag, e instanceof Error ? e.message : 'send failed');
    if (opts.throwOnError) throw e;
    return false;
  }
}
