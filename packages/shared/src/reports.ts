import { z } from 'zod';
import { dateOnlySchema } from './members';
import type { LoanMemberRef } from './loans';

// ---- dashboard (D-086)
export interface DashboardDto {
  role: 'ADMIN' | 'MASTER' | 'MEMBER';
  asOf: string;
  /** YYYY-MM-01 of the month the "this month" figures belong to. */
  month: string;
  /** Admin only. */
  cash: { cashBalance: string; availableForLoans: string } | null;
  /** Loans in the viewer's scope: all (Admin), their members' and own (Master), own (Member). Owed principal is a receivable, never cash. */
  loans: {
    running: number;
    principalOutstanding: string;
    overdueDues: { count: number; amount: string };
    upcomingDues: { count: number; amount: string };
  };
  contributions: { expected: string; paid: string; pendingMembers: number; pendingAmount: string };
  /** Admin only. */
  thisMonth: { loanPrincipalReceived: string; loanInterestReceived: string; penalties: string; otherIncome: string; expenses: string } | null;
  /** Admin only: things waiting for a decision. */
  waiting: { contributionClaims: number; loanPaymentClaims: number; loanRequests: number } | null;
  /** Master only. */
  assignedMembers: number | null;
  /** Member only. */
  totalContributed: string | null;
  nextLoanDue: { loanNumber: string; dueDate: string; amount: string } | null;
}

// ---- reports (D-087)
export type ReportColumnKind = 'text' | 'money' | 'date' | 'int';
export interface ReportColumn {
  key: string;
  label: string;
  kind: ReportColumnKind;
}
export type ReportCell = string | number | null;
export interface ReportTableDto {
  title: string;
  subtitle: string | null;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  /** Same keys as the columns; null when a column has no total. */
  totals: Record<string, ReportCell> | null;
}

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
export const reportQuerySchema = z.object({
  month: monthSchema.optional(),
  year: z.string().regex(/^\d{4}$/, 'Use YYYY').optional(),
  status: z.enum(['REQUESTED', 'APPROVED', 'DISBURSED', 'CLOSED', 'REJECTED', 'CANCELLED']).optional(),
});
export type ReportQuery = z.infer<typeof reportQuerySchema>;

// ---- member history
export interface MemberHistoryEntryDto {
  date: string;
  kind: 'CONTRIBUTION' | 'PENALTY' | 'LOAN_PAID_OUT' | 'LOAN_PAYMENT';
  description: string;
  /** Positive = money the member paid in, negative = money paid out to the member. */
  amount: string;
  reference: string | null;
}
export interface MemberHistoryDto {
  member: LoanMemberRef;
  totals: {
    contributed: string;
    penaltiesPaid: string;
    loansReceived: string;
    principalRepaid: string;
    interestPaid: string;
    loanPrincipalOutstanding: string;
  };
  entries: MemberHistoryEntryDto[];
}
export const memberHistoryQuerySchema = z.object({ from: dateOnlySchema.optional(), to: dateOnlySchema.optional() });
