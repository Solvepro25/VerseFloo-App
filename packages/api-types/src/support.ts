import { z } from 'zod';
import { Email } from './common';

/** POST /v1/support/messages (public, landing contact form). */
export const ContactRequest = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(120),
  email: Email,
  message: z.string().trim().min(10, 'Tell us a little more (10 characters or more)').max(4000),
});
export type ContactRequest = z.infer<typeof ContactRequest>;
export const ContactResponse = z.object({ id: z.string(), receivedAt: z.string() });
export type ContactResponse = z.infer<typeof ContactResponse>;
