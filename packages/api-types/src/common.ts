import { z } from 'zod';

/** Standard error envelope returned by every endpoint on failure. */
export const ApiError = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;

export const Email = z.string().trim().min(1, 'Enter your email').email('Enter a valid email');

export const Paginated = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), page: z.number().int().min(1), pageSize: z.number().int(), total: z.number().int() });

export const PageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().optional(),
});
export type PageQuery = z.infer<typeof PageQuery>;
