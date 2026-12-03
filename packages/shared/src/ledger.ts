import { z } from 'zod';
import { moneySchema, paginationQuerySchema } from './common';
import { dateOnlySchema } from './members';

const positiveMoney = moneySchema.refine((s) => Number(s) > 0, 'Must be greater than zero');
const reasonText = z.string().trim().min(3, 'Please write a short description').max(300);

// ---- expense categories (D-084)
export const createExpenseCategorySchema = z.object({ name: z.string().trim().min(2).max(60) });
export type CreateExpenseCategoryInput = z.infer<typeof createExpenseCategorySchema>;
export const updateExpenseCategorySchema = z
  .object({ name: z.string().trim().min(2).max(60).optional(), active: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.active !== undefined, 'Nothing to change');
export type UpdateExpenseCategoryInput = z.infer<typeof updateExpenseCategorySchema>;
export interface ExpenseCategoryDto {
  id: string;
  name: string;
  active: boolean;
}

// ---- expenses (D-083)
export const createExpenseSchema = z.object({
  categoryId: z.string().uuid(),
  amount: positiveMoney,
  expenseDate: dateOnlySchema,
  payee: z.string().trim().max(100).optional(),
  description: reasonText,
  proofKey: z.string().max(300).optional(),
});
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;

export const EXPENSE_STATUSES = ['POSTED', 'REVERSED'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const expenseListQuerySchema = paginationQuerySchema.extend({
  categoryId: z.string().uuid().optional(),
  status: z.enum(EXPENSE_STATUSES).optional(),
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
});
export type ExpenseListQuery = z.infer<typeof expenseListQuerySchema>;

export const reverseEntrySchema = z.object({ reason: reasonText });
export type ReverseEntryInput = z.infer<typeof reverseEntrySchema>;

export interface ExpenseDto {
  id: string;
  category: { id: string; name: string };
  amount: string;
  expenseDate: string;
  payee: string | null;
  description: string;
  hasProof: boolean;
  status: ExpenseStatus;
  reversalReason: string | null;
  createdAt: string;
}

// ---- other ledger entries (D-085)
export const otherEntrySchema = z.object({ amount: positiveMoney, date: dateOnlySchema, description: reasonText });
export type OtherEntryInput = z.infer<typeof otherEntrySchema>;
export const adjustmentSchema = otherEntrySchema.extend({ direction: z.enum(['IN', 'OUT']) });
export type AdjustmentInput = z.infer<typeof adjustmentSchema>;

export const LEDGER_TYPES = [
  'OPENING_BALANCE',
  'COLLECTION',
  'PENALTY',
  'EMI_RECEIPT',
  'OTHER_INCOME',
  'LOAN_DISBURSEMENT',
  'EXPENSE',
  'OTHER_PAYMENT',
  'ADJUSTMENT',
  'REVERSAL',
] as const;
export type LedgerTypeName = (typeof LEDGER_TYPES)[number];

export const ledgerListQuerySchema = paginationQuerySchema.extend({
  type: z.enum(LEDGER_TYPES).optional(),
  direction: z.enum(['IN', 'OUT']).optional(),
  status: z.enum(['POSTED', 'REVERSED']).optional(),
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
});
export type LedgerListQuery = z.infer<typeof ledgerListQuerySchema>;

export interface LedgerEntryDto {
  id: string;
  type: LedgerTypeName;
  direction: 'IN' | 'OUT';
  amount: string;
  principalAmount: string | null;
  interestAmount: string | null;
  transactionDate: string;
  description: string | null;
  status: 'POSTED' | 'REVERSED';
  referenceType: string | null;
  referenceId: string | null;
  reversalOfId: string | null;
  createdAt: string;
}

// ---- balance, reconciliation, snapshots
export interface BalanceDto {
  /** Cash the society has now: all IN less all OUT in the ledger. */
  cashBalance: string;
  /** What a new loan may use today: the ledger cash (D-062). */
  availableForLoans: string;
  /** Receivable, never cash: principal still owed on running loans. */
  loanPrincipalOutstanding: string;
  runningLoans: number;
  /** Totals of live (not reversed) entries by kind. */
  totals: {
    openingBalance: string;
    collections: string;
    penalties: string;
    emiPrincipal: string;
    emiInterest: string;
    otherIncome: string;
    loansDisbursed: string;
    expenses: string;
    otherPayments: string;
    adjustmentsNet: string;
  };
  asOf: string;
}

export interface ReconciliationCheckDto {
  code: string;
  label: string;
  expected: string;
  actual: string;
  difference: string;
  ok: boolean;
}
export interface ReconciliationDto {
  ok: boolean;
  checkedAt: string;
  checks: ReconciliationCheckDto[];
}

export const generateSnapshotSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM') });
export type GenerateSnapshotInput = z.infer<typeof generateSnapshotSchema>;

export interface SnapshotDto {
  id: string;
  month: string;
  version: number;
  periodStart: string;
  periodEnd: string;
  openingCash: string;
  collectionsReceived: string;
  penaltiesReceived: string;
  emiPrincipalReceived: string;
  emiInterestReceived: string;
  otherIncome: string;
  loansDisbursed: string;
  expensesPaid: string;
  otherPayments: string;
  openingBalanceEntries: string;
  adjustmentsNet: string;
  reversalsNet: string;
  closingCash: string;
  outstandingPrincipal: string;
  generatedAt: string;
}
