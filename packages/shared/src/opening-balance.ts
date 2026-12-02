import { z } from 'zod';
import { moneySchema } from './common';
import { dateOnlySchema } from './members';

/** Set or correct the society's starting cash (D-064). Zero is allowed: it withdraws the opening entry. */
export const setOpeningBalanceSchema = z.object({
  amount: moneySchema,
  /** The date the books start from; defaults to today. */
  asOfDate: dateOnlySchema.optional(),
  /** Mandatory when an earlier opening balance is being replaced. */
  reason: z.string().trim().max(300).optional(),
});
export type SetOpeningBalanceInput = z.infer<typeof setOpeningBalanceSchema>;

export interface OpeningBalanceDto {
  /** null until it has been set. */
  amount: string | null;
  asOfDate: string | null;
  setAt: string | null;
  /** Current cash in the ledger (opening balance plus everything since). */
  cashBalance: string;
  /** Earlier values, newest first. */
  history: { amount: string; asOfDate: string; setAt: string; status: 'ACTIVE' | 'REVERSED' }[];
}
