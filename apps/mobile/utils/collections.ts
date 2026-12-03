import type { CollectionDto, PaymentMode, PaymentStatus } from '@society/shared';

export const MODE_LABEL: Record<PaymentMode, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  OTHER: 'Other',
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING_APPROVAL: 'Awaiting approval',
  CONFIRMED: 'Paid',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  REVERSED: 'Reversed',
};

/** 2026-12-01 -> Dec 2026 */
export function formatMonth(ymd: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [y, m] = ymd.split('-');
  return `${months[Number(m) - 1]} ${y}`;
}

export function addMonths(monthStart: string, n: number): string {
  const [y, m] = monthStart.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export type DueState = 'PAID' | 'AWAITING' | 'OVERDUE' | 'DUE';

/** The single label a due month shows in lists. */
export function dueState(c: CollectionDto): DueState {
  if (c.status === 'PAID') return 'PAID';
  if (c.payment?.status === 'PENDING_APPROVAL') return 'AWAITING';
  return c.overdue ? 'OVERDUE' : 'DUE';
}

export const DUE_LABEL: Record<DueState, string> = { PAID: 'PAID', AWAITING: 'AWAITING APPROVAL', OVERDUE: 'OVERDUE', DUE: 'DUE' };
export const DUE_TONE: Record<DueState, 'success' | 'warn' | 'danger' | 'muted'> = {
  PAID: 'success',
  AWAITING: 'warn',
  OVERDUE: 'danger',
  DUE: 'muted',
};
