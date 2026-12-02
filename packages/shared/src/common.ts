import { z } from 'zod';

export const ROLE_CODES = ['ADMIN', 'MASTER_MEMBER', 'GENERAL_MEMBER'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

/** Money is always a decimal string with up to 2 fraction digits, e.g. "500.00". Never a JS number. */
export const moneySchema = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Invalid amount (max 2 decimals)');
export type Money = z.infer<typeof moneySchema>;

/** Indian mobile number, 10 digits starting 6-9 (no country code). */
export const mobileSchema = z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number');

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number };
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: { field?: string; issue: string }[];
    requestId?: string;
  };
}
