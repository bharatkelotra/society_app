import { z } from 'zod';
import { moneySchema, paginationQuerySchema } from './common';
import { PAYMENT_MODES, PAYMENT_STATUSES, PaymentMode, PaymentStatus } from './collections';
import { dateOnlySchema } from './members';
import type { LoanMemberRef } from './loans';

export const LOAN_DUE_STATUSES = ['PENDING', 'PAID', 'CANCELLED'] as const;
export type LoanDueStatus = (typeof LOAN_DUE_STATUSES)[number];

const positiveMoney = moneySchema.refine((s) => Number(s) > 0, 'Must be greater than zero');
const reasonText = z.string().trim().min(3, 'Please give a reason').max(300);

/**
 * Pay one monthly due. The server fixes the interest and the late penalty; `principalAmount` (optional) is how much
 * principal to repay: at least the month's minimum, at most what is still owed (D-070).
 */
export const submitLoanPaymentSchema = z.object({
  dueId: z.string().uuid(),
  principalAmount: positiveMoney.optional(),
  paymentMode: z.enum(PAYMENT_MODES),
  paymentDate: dateOnlySchema,
  transactionReference: z.string().trim().max(100).optional(),
  proofKey: z.string().max(300).optional(),
  /** Admin only: charge this penalty instead of the calculated one (reason required). */
  penaltyAmount: moneySchema.optional(),
  penaltyReason: z.string().trim().min(3).max(300).optional(),
});
export type SubmitLoanPaymentInput = z.infer<typeof submitLoanPaymentSchema>;

/** One claim for several loans' monthly dues (a master paying for their loans). Minimum principal each; one due per loan. */
export const submitLoanBatchSchema = z.object({
  dueIds: z
    .array(z.string().uuid())
    .min(1, 'Choose at least one due')
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length, 'The same due was chosen twice'),
  paymentMode: z.enum(PAYMENT_MODES),
  paymentDate: dateOnlySchema,
  transactionReference: z.string().trim().max(100).optional(),
  proofKey: z.string().max(300).optional(),
});
export type SubmitLoanBatchInput = z.infer<typeof submitLoanBatchSchema>;

export const quoteLoanPaymentSchema = z.object({
  dueId: z.string().uuid(),
  principalAmount: positiveMoney.optional(),
  paymentDate: dateOnlySchema,
});
export type QuoteLoanPaymentInput = z.infer<typeof quoteLoanPaymentSchema>;

export const approveLoanPaymentSchema = z.object({
  penaltyAmount: moneySchema.optional(),
  penaltyReason: z.string().trim().min(3, 'Please give a reason').max(300).optional(),
});
export type ApproveLoanPaymentInput = z.infer<typeof approveLoanPaymentSchema>;

export const rejectLoanPaymentSchema = z.object({ reason: reasonText });
export type RejectLoanPaymentInput = z.infer<typeof rejectLoanPaymentSchema>;
export const reverseLoanPaymentSchema = rejectLoanPaymentSchema;

export const reverseDisbursementSchema = z.object({ reason: reasonText });
export type ReverseDisbursementInput = z.infer<typeof reverseDisbursementSchema>;

/** Admin closes a running loan early by receiving everything still owed (D-077). The description is mandatory. */
export const forecloseLoanSchema = z.object({
  paymentMode: z.enum(PAYMENT_MODES),
  paymentDate: dateOnlySchema,
  transactionReference: z.string().trim().max(100).optional(),
  proofKey: z.string().max(300).optional(),
  description: reasonText,
  /** Reduce (or waive with 0) the total late penalty; never more than calculated. A reason is required. */
  penaltyAmount: moneySchema.optional(),
  penaltyReason: z.string().trim().min(3).max(300).optional(),
});
export type ForecloseLoanInput = z.infer<typeof forecloseLoanSchema>;

export const foreclosureQuoteQuerySchema = z.object({ paymentDate: dateOnlySchema });
export type ForeclosureQuoteQuery = z.infer<typeof foreclosureQuoteQuerySchema>;

/** Late penalty per account per day for loans (D-067). */
export const setLoanPenaltySchema = z.object({ perAccountPerDay: moneySchema });
export type SetLoanPenaltyInput = z.infer<typeof setLoanPenaltySchema>;

export const loanPaymentListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PAYMENT_STATUSES).optional(),
  loanId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
});
export type LoanPaymentListQuery = z.infer<typeof loanPaymentListQuerySchema>;

export const loanDueListQuerySchema = paginationQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  status: z.enum(LOAN_DUE_STATUSES).optional(),
  loanId: z.string().uuid().optional(),
  /** Only dues past their last date to pay. */
  overdue: z.enum(['true', 'false']).optional(),
});
export type LoanDueListQuery = z.infer<typeof loanDueListQuerySchema>;

export interface LoanDueDto {
  id: string;
  loanId: string;
  loanNumber: string;
  beneficiary: LoanMemberRef;
  responsibleMaster: LoanMemberRef;
  /** YYYY-MM-01 */
  dueMonth: string;
  dueDate: string;
  accountCount: number;
  openingPrincipal: string;
  interestDue: string;
  /** Minimum principal for the month. */
  principalDue: string;
  /** interestDue + principalDue */
  minimumTotal: string;
  status: LoanDueStatus;
  overdue: boolean;
  daysLate: number;
  /** Penalty accrued to today while unpaid (D-067); 0 once paid or while a claim is waiting. */
  penaltyDue: string;
  principalPaid: string;
  interestPaid: string;
  penaltyPaid: string;
  paidAt: string | null;
  /** The open claim or the confirmed payment for this month, if any. */
  payment: { id: string; status: PaymentStatus } | null;
}

export interface LoanPaymentQuoteDto {
  dueId: string;
  loanNumber: string;
  paymentDate: string;
  interest: string;
  principal: string;
  minimumPrincipal: string;
  daysLate: number;
  accountCount: number;
  penaltyPerAccountPerDay: string;
  penalty: string;
  total: string;
  principalAfter: string;
  closesLoan: boolean;
}

export interface ForeclosureQuoteDto {
  loanNumber: string;
  paymentDate: string;
  outstandingPrincipal: string;
  interest: string;
  penalty: string;
  /** What the member pays: principal + interest + penalty. */
  total: string;
  /** The months settled, oldest first. */
  months: { dueMonth: string; interest: string; principal: string; penalty: string; daysLate: number }[];
}

export interface LoanPaymentDto {
  id: string;
  loanId: string;
  loanNumber: string;
  beneficiary: LoanMemberRef;
  responsibleMaster: LoanMemberRef;
  dueMonth: string;
  principalAmount: string;
  interestAmount: string;
  penaltyComputed: string;
  penaltyAmount: string;
  penaltyAdjusted: boolean;
  penaltyReason: string | null;
  totalAmount: string;
  paymentDate: string;
  paymentMode: PaymentMode;
  transactionReference: string | null;
  hasProof: boolean;
  status: PaymentStatus;
  recordedByAdmin: boolean;
  batchId: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  reversalReason: string | null;
  createdAt: string;
  submittedByMe: boolean;
  /** Part of an early closure of the loan (D-077). */
  foreclosure: boolean;
}

export interface LoanBatchResultDto {
  batchId: string;
  count: number;
  totalAmount: string;
  totalPenalty: string;
  payments: LoanPaymentDto[];
}
