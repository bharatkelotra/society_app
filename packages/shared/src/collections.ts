import { z } from 'zod';
import { moneySchema, paginationQuerySchema } from './common';
import { dateOnlySchema } from './members';

export const PAYMENT_MODES = ['CASH', 'UPI', 'BANK_TRANSFER', 'OTHER'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const PAYMENT_STATUSES = ['PENDING_APPROVAL', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'REVERSED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type CollectionStatus = 'PENDING' | 'PAID';

/** First day of a month as YYYY-MM-01. Accepts YYYY-MM or YYYY-MM-DD and normalizes to the 1st. */
export const monthSchema = z
  .string()
  .regex(/^\d{4}-\d{2}(-\d{2})?$/, 'Use YYYY-MM')
  .transform((s) => `${s.slice(0, 7)}-01`)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'Invalid month');

export const collectionListQuerySchema = paginationQuerySchema
  .extend({ pageSize: z.coerce.number().int().min(1).max(200).default(50) })
  .extend({
    month: monthSchema,
    memberId: z.string().uuid().optional(),
    status: z.enum(['PENDING', 'PAID']).optional(),
  });
export type CollectionListQuery = z.infer<typeof collectionListQuerySchema>;

export const memberCollectionsQuerySchema = z.object({
  /** How many most recent months to return (default 12, max 60). */
  months: z.coerce.number().int().min(1).max(60).default(12),
});
export type MemberCollectionsQuery = z.infer<typeof memberCollectionsQuerySchema>;

export const generateCollectionsSchema = z.object({ month: monthSchema });
export type GenerateCollectionsInput = z.infer<typeof generateCollectionsSchema>;

/**
 * Submit a payment for one due month. The amount is NOT sent: the server always uses the month's expected
 * amount (full-month payments only, D-045).
 */
export const submitPaymentSchema = z.object({
  collectionId: z.string().uuid(),
  paymentMode: z.enum(PAYMENT_MODES),
  paymentDate: dateOnlySchema,
  transactionReference: z.string().trim().max(100).optional(),
  proofKey: z.string().max(300).optional(),
  /** Admin only (recording on behalf): charge this penalty instead of the calculated one. A reason is then required. */
  penaltyAmount: moneySchema.optional(),
  penaltyReason: z.string().trim().min(3).max(300).optional(),
});
export type SubmitPaymentInput = z.infer<typeof submitPaymentSchema>;

/**
 * One claim covering several due months of several members (a master paying for their members, or an Admin recording a
 * lump sum). One payment per due month is created; all share the mode, date, reference and screenshot (D-053).
 */
export const submitBatchPaymentSchema = z.object({
  collectionIds: z
    .array(z.string().uuid())
    .min(1, 'Choose at least one due')
    .max(100, 'At most 100 dues in one request')
    .refine((ids) => new Set(ids).size === ids.length, 'The same due was chosen twice'),
  paymentMode: z.enum(PAYMENT_MODES),
  paymentDate: dateOnlySchema,
  transactionReference: z.string().trim().max(100).optional(),
  proofKey: z.string().max(300).optional(),
});
export type SubmitBatchPaymentInput = z.infer<typeof submitBatchPaymentSchema>;

/**
 * Approving may adjust the late-payment penalty (D-056): omit both fields to charge the calculated penalty; send
 * `penaltyAmount` (e.g. "0.00" for a member who paid on time but forgot to report) with a `penaltyReason`.
 */
export const approvePaymentSchema = z.object({
  penaltyAmount: moneySchema.optional(),
  penaltyReason: z.string().trim().min(3, 'Please give a reason').max(300).optional(),
});
export type ApprovePaymentInput = z.infer<typeof approvePaymentSchema>;

/** Preview what paying these dues on a given date costs (contribution + penalty). No side effects. */
export const quotePaymentSchema = z.object({
  collectionIds: z.array(z.string().uuid()).min(1).max(100),
  paymentDate: dateOnlySchema,
});
export type QuotePaymentInput = z.infer<typeof quotePaymentSchema>;

export const setPenaltySchema = z.object({ perDay: moneySchema });
export type SetPenaltyInput = z.infer<typeof setPenaltySchema>;

export const rejectPaymentSchema = z.object({ reason: z.string().trim().min(3, 'Please give a reason').max(300) });
export type RejectPaymentInput = z.infer<typeof rejectPaymentSchema>;
export const reversePaymentSchema = rejectPaymentSchema;
export type ReversePaymentInput = RejectPaymentInput;

export const paymentListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PAYMENT_STATUSES).optional(),
  memberId: z.string().uuid().optional(),
  /** Only the payments submitted together in one batch request. */
  batchId: z.string().uuid().optional(),
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;

export const setContributionRateSchema = z.object({
  amount: moneySchema.refine((v) => Number(v) > 0, 'Amount must be greater than zero'),
  /** The month the new amount starts from. Must be after the current month. */
  effectiveFrom: monthSchema,
});
export type SetContributionRateInput = z.infer<typeof setContributionRateSchema>;

export const setDueDaySchema = z.object({ day: z.number().int().min(1).max(28) });
export type SetDueDayInput = z.infer<typeof setDueDaySchema>;

export interface MemberRef {
  id: string;
  name: string;
  memberCode: string;
}

export interface PaymentSummaryDto {
  id: string;
  status: PaymentStatus;
}

export interface CollectionDto {
  id: string;
  member: MemberRef;
  /** The viewer may pay or submit this due (Admin, the member, the member's master). Everyone may see it. */
  canPay: boolean;
  /** YYYY-MM-01 */
  collectionMonth: string;
  dueDate: string;
  expectedAmount: string;
  paidAmount: string;
  status: CollectionStatus;
  overdue: boolean;
  /** Days after the last date to pay (0 when on time or already paid). */
  daysLate: number;
  /** Penalty accrued so far to today while the month is unpaid (D-056). */
  penaltyDue: string;
  /** Penalty that was collected together with the payment. */
  penaltyPaid: string;
  /** The open claim or the confirmed payment for this month, if any. */
  payment: PaymentSummaryDto | null;
}

export interface CollectionListDto {
  data: CollectionDto[];
  meta: { page: number; pageSize: number; total: number };
  summary: {
    month: string;
    totalExpected: string;
    totalCollected: string;
    totalPenaltyCollected: string;
    paidCount: number;
    pendingCount: number;
  };
}

export interface PaymentDto {
  id: string;
  member: MemberRef;
  collection: { id: string; collectionMonth: string; expectedAmount: string } | null;
  /** The month's contribution. */
  amount: string;
  /** Penalty calculated from the payment date, and what is (or will be) charged. */
  penaltyComputed: string;
  penaltyAmount: string;
  /** True when the Admin changed the penalty from the calculated value. */
  penaltyAdjusted: boolean;
  penaltyReason: string | null;
  /** Contribution + penalty. */
  totalAmount: string;
  paymentDate: string;
  paymentMode: PaymentMode;
  transactionReference: string | null;
  hasProof: boolean;
  status: PaymentStatus;
  recordedByAdmin: boolean;
  /** Who entered it: the Admin on behalf, the member themself, or their master on their behalf. */
  enteredBy: 'ADMIN' | 'MEMBER' | 'MASTER';
  /** Payments submitted in the same request share this id. */
  batchId: string | null;
  /** True when the signed-in user is the one who submitted it (only they can cancel a pending claim). */
  submittedByMe: boolean;
  reviewedAt: string | null;
  rejectionReason: string | null;
  reversalReason: string | null;
  createdAt: string;
}

export interface BatchPaymentResultDto {
  batchId: string;
  count: number;
  /** Contributions + penalties. */
  totalAmount: string;
  totalPenalty: string;
  payments: PaymentDto[];
}

export interface PaymentQuoteItemDto {
  collectionId: string;
  member: MemberRef;
  collectionMonth: string;
  dueDate: string;
  contribution: string;
  daysLate: number;
  penalty: string;
  total: string;
  status: CollectionStatus;
}

export interface PaymentQuoteDto {
  paymentDate: string;
  penaltyPerDay: string;
  items: PaymentQuoteItemDto[];
  totalContribution: string;
  totalPenalty: string;
  total: string;
}

export interface ContributionRateDto {
  effectiveFrom: string;
  amount: string;
}

export interface CollectionSettingsDto {
  currentAmount: string;
  /** Last date to pay, as a day of the month. */
  dueDay: number;
  /** Late penalty per member per day. */
  penaltyPerDay: string;
  rates: ContributionRateDto[];
}
