import { z } from 'zod';
import { paginationQuerySchema } from './common';
import type { LoanMemberRef } from './loans';

export const RECEIPT_KINDS = ['CONTRIBUTION', 'LOAN_PAYMENT'] as const;
export type ReceiptKindName = (typeof RECEIPT_KINDS)[number];

export interface ReceiptLineDto {
  label: string;
  amount: string;
}

export interface ReceiptDto {
  id: string;
  receiptNumber: string;
  societyName: string;
  kind: ReceiptKindName;
  /** payments.id or loan_payments.id */
  paymentId: string;
  member: LoanMemberRef;
  title: string;
  lines: ReceiptLineDto[];
  totalAmount: string;
  paymentDate: string;
  paymentMode: string;
  transactionReference: string | null;
  receivedBy: string;
  status: 'VALID' | 'VOID';
  voidReason: string | null;
  createdAt: string;
}

export const receiptListQuerySchema = paginationQuerySchema.extend({
  memberId: z.string().uuid().optional(),
  kind: z.enum(RECEIPT_KINDS).optional(),
  status: z.enum(['VALID', 'VOID']).optional(),
  paymentId: z.string().uuid().optional(),
});
export type ReceiptListQuery = z.infer<typeof receiptListQuerySchema>;

export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  message: string;
  relatedType: string | null;
  relatedId: string | null;
  read: boolean;
  createdAt: string;
}

export const notificationListQuerySchema = paginationQuerySchema.extend({
  unread: z.enum(['true', 'false']).optional(),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export interface ReminderRunDto {
  date: string;
  /** Members who got a reminder in this run. */
  memberReminders: number;
  /** Masters who got their daily summary in this run. */
  masterSummaries: number;
}
