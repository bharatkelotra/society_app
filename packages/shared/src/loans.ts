import { z } from 'zod';
import { moneySchema, paginationQuerySchema } from './common';
import { dateOnlySchema } from './members';

export const LOAN_STATUSES = ['REQUESTED', 'APPROVED', 'REJECTED', 'DISBURSED', 'CLOSED', 'CANCELLED'] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

/** Monthly interest rate in percent of the remaining principal, e.g. "1.00" = 1% per month (D-059). 0 = interest-free. */
export const ratePercentSchema = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a rate like 1 or 1.5')
  .refine((s) => Number(s) <= 100, 'The rate cannot be more than 100%');

const positiveMoney = moneySchema.refine((s) => Number(s) > 0, 'Must be greater than zero');
/** Whole number of accounts, at least 1. */
export const accountCountSchema = z.number().int('Whole number of accounts').min(1, 'At least 1 account').max(1000);

const reason = z.string().trim().min(3, 'Give a reason (at least 3 characters)').max(300);

/** The Admin creates a loan request. The master defaults to the beneficiary's current master; the rate to the society setting. */
export const createLoanSchema = z.object({
  beneficiaryMemberId: z.string().uuid(),
  responsibleMasterMemberId: z.string().uuid().optional(),
  principalAmount: positiveMoney,
  /** How many member accounts the loan is taken against (D-066). Limit and late penalty scale with it. */
  accountCount: accountCountSchema,
  /** Minimum principal to repay every month (D-059). */
  emiAmount: positiveMoney,
  interestRateMonthly: ratePercentSchema.optional(),
  /** Optional; otherwise the 10th of the month after the loan is disbursed. */
  firstDueDate: dateOnlySchema.optional(),
  notes: z.string().trim().max(500).optional(),
});
export type CreateLoanInput = z.infer<typeof createLoanSchema>;

/** Edit a loan that is still only REQUESTED. */
export const updateLoanSchema = createLoanSchema
  .omit({ beneficiaryMemberId: true })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdateLoanInput = z.infer<typeof updateLoanSchema>;

/** Change the terms of an APPROVED or DISBURSED loan (Admin, audited, reason required; D-060). */
export const restructureLoanSchema = z
  .object({
    emiAmount: positiveMoney.optional(),
    accountCount: accountCountSchema.optional(),
    interestRateMonthly: ratePercentSchema.optional(),
    firstDueDate: dateOnlySchema.optional(),
    responsibleMasterMemberId: z.string().uuid().optional(),
    /** Only while the loan is APPROVED (money has not left yet). */
    principalAmount: positiveMoney.optional(),
    reason,
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'reason'), 'Change at least one term');
export type RestructureLoanInput = z.infer<typeof restructureLoanSchema>;

export const rejectLoanSchema = z.object({ reason });
export type RejectLoanInput = z.infer<typeof rejectLoanSchema>;
export const cancelLoanSchema = z.object({ reason });
export type CancelLoanInput = z.infer<typeof cancelLoanSchema>;

export const disburseLoanSchema = z.object({
  /** Defaults to today; cannot be in the future. */
  disbursementDate: dateOnlySchema.optional(),
});
export type DisburseLoanInput = z.infer<typeof disburseLoanSchema>;

export const loanListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(LOAN_STATUSES).optional(),
  memberId: z.string().uuid().optional(),
});
export type LoanListQuery = z.infer<typeof loanListQuerySchema>;

/** Largest loan per account; null removes the limit. Applies to loans created or changed after this (D-066). */
export const setLoanLimitSchema = z.object({ amountPerAccount: positiveMoney.nullable() });
export type SetLoanLimitInput = z.infer<typeof setLoanLimitSchema>;

export const setLoanInterestSchema = z.object({ ratePercent: ratePercentSchema });
export type SetLoanInterestInput = z.infer<typeof setLoanInterestSchema>;

export interface LoanMemberRef {
  id: string;
  name: string;
  memberCode: string;
}

export interface LoanRestructureDto {
  id: string;
  reason: string;
  changedAt: string;
  changedBy: string | null;
  /** Only the terms that changed, as strings: { emiAmount: { from, to } }. */
  changes: Record<string, { from: string | null; to: string | null }>;
}

export interface LoanDto {
  id: string;
  loanNumber: string;
  beneficiary: LoanMemberRef;
  /** The beneficiary's current master (who may pay for them, with the responsible master). */
  beneficiaryMasterId: string | null;
  responsibleMaster: LoanMemberRef;
  principalAmount: string;
  /** Member accounts the loan is taken against. */
  accountCount: number;
  /** Minimum principal to repay each month. */
  emiAmount: string;
  /** Percent per month of the remaining principal. */
  interestRateMonthly: string;
  /** Months needed if only the minimum EMI is paid: ceil(principal / EMI). */
  expectedInstallments: number;
  /** Principal still owed. Equals the principal once disbursed; 0 before disbursal and after closing. */
  outstandingPrincipal: string;
  /** Interest for one month on the outstanding principal at the current rate. */
  monthlyInterest: string;
  status: LoanStatus;
  loanDate: string;
  firstDueDate: string | null;
  disbursementDate: string | null;
  notes: string | null;
  requestedAt: string;
  approvedAt: string | null;
  disbursedAt: string | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  /** Set when the Admin closed the loan early (D-077). */
  foreclosedAt: string | null;
  foreclosureReason: string | null;
}

export interface LoanDetailDto extends LoanDto {
  restructures: LoanRestructureDto[];
}

export interface LoanCashPositionDto {
  /** Ledger balance: money in minus money out. No reserved amount (D-062). */
  availableCash: string;
}
