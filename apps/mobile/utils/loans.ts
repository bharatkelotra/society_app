import type { LoanStatus } from '@society/shared';

export const LOAN_STATUS_LABEL: Record<LoanStatus, string> = {
  REQUESTED: 'REQUESTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  DISBURSED: 'ACTIVE',
  CLOSED: 'CLOSED',
  CANCELLED: 'CANCELLED',
};

export const LOAN_STATUS_TONE: Record<LoanStatus, 'muted' | 'success' | 'warn' | 'danger'> = {
  REQUESTED: 'warn',
  APPROVED: 'warn',
  REJECTED: 'danger',
  DISBURSED: 'success',
  CLOSED: 'muted',
  CANCELLED: 'muted',
};

/** Field names used in a restructure history, in plain words. */
export const TERM_LABEL: Record<string, string> = {
  principalAmount: 'Loan amount',
  accountCount: 'Number of accounts',
  emiAmount: 'Minimum monthly principal',
  interestRateMonthly: 'Interest per month (%)',
  firstDueDate: 'First due date',
  responsibleMasterMemberId: 'Responsible master',
};
