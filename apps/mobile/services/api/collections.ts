import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BatchPaymentResultDto,
  CollectionDto,
  CollectionListDto,
  CollectionSettingsDto,
  Paginated,
  PaymentDto,
  PaymentQuoteDto,
  PaymentStatus,
  SetContributionRateInput,
  SubmitBatchPaymentInput,
  SubmitPaymentInput,
} from '@society/shared';
import { File } from 'expo-file-system';
import type { PickedImage } from '../platform';
import { api } from './client';

const qs = (params: Record<string, string | number | undefined>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export const useMonthCollections = (month: string) =>
  useQuery({
    queryKey: ['collections', 'month', month],
    queryFn: () => api<CollectionListDto>(`/collections${qs({ month, pageSize: 200 })}`),
  });

export const useMemberCollections = (memberId: string | null | undefined, months = 12) =>
  useQuery({
    queryKey: ['collections', 'member', memberId, months],
    queryFn: () => api<CollectionDto[]>(`/members/${memberId}/collections${qs({ months })}`),
    enabled: !!memberId,
  });

export const usePayments = (filters: { status?: PaymentStatus; memberId?: string; batchId?: string } = {}, enabled = true) =>
  useQuery({
    queryKey: ['payments', filters],
    queryFn: () => api<Paginated<PaymentDto>>(`/payments${qs({ ...filters, pageSize: 100 })}`),
    enabled,
  });

export const usePayment = (id: string) =>
  useQuery({ queryKey: ['payment', id], queryFn: () => api<PaymentDto>(`/payments/${id}`), enabled: !!id });

export const useCollectionSettings = () =>
  useQuery({ queryKey: ['settings', 'collections'], queryFn: () => api<CollectionSettingsDto>('/settings/collections') });

/** Anything that changes a payment changes the dues, the approval queue and the details. */
function useInvalidate() {
  const qc = useQueryClient();
  return () => Promise.all(['collections', 'payments', 'payment'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

/** Step 1 of a claim: upload the screenshot; the returned key is referenced by the claim. */
export function useUploadProof() {
  return useMutation({
    mutationFn: async (img: PickedImage) => {
      // The image is sent as the raw request body: this Expo fetch does not support multipart parts for local files,
      // and RN Blobs are not serialized as bytes, so read the file's bytes directly.
      const bytes = await new File(img.uri).bytes();
      return api<{ proofKey: string }>('/uploads/payment-proof', { rawBody: bytes, contentType: img.mimeType });
    },
  });
}

export function useSubmitPayment() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ input, key }: { input: SubmitPaymentInput; key: string }) =>
      api<PaymentDto>('/payments', { body: input, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

/** One claim for many dues (a master paying for their members). */
export function useSubmitBatch() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ input, key }: { input: SubmitBatchPaymentInput; key: string }) =>
      api<BatchPaymentResultDto>('/payments/batch', { body: input, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

export function usePaymentAction(id: string, action: 'approve' | 'reject' | 'cancel' | 'reverse') {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ reason, key, body }: { reason?: string; key: string; body?: Record<string, unknown> }) =>
      api<PaymentDto>(`/payments/${id}/${action}`, {
        method: 'POST',
        body: body ?? (reason ? { reason } : {}),
        idempotencyKey: action === 'cancel' ? undefined : key,
      }),
    onSuccess: invalidate,
  });
}

/** Admin: approve every still-waiting payment of a batch in one request. */
export function useApproveBatch(batchId: string | null | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ key }: { key: string }) =>
      api<BatchPaymentResultDto>(`/payments/batch/${batchId}/approve`, { method: 'POST', body: {}, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

/** What paying these dues on a date costs (contribution + late penalty), calculated by the server. */
export const useQuote = (collectionIds: string[], paymentDate: string) =>
  useQuery({
    queryKey: ['quote', collectionIds, paymentDate],
    queryFn: () => api<PaymentQuoteDto>('/payments/quote', { method: 'POST', body: { collectionIds, paymentDate } }),
    enabled: collectionIds.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate),
    retry: 2,
  });

export function useSetPenalty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (perDay: string) => api<CollectionSettingsDto>('/settings/penalty', { method: 'PUT', body: { perDay } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
}

export function useSetContributionRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SetContributionRateInput) => api<CollectionSettingsDto>('/settings/contribution-rate', { method: 'PUT', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
}

export function useSetDueDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (day: number) => api<CollectionSettingsDto>('/settings/due-day', { method: 'PUT', body: { day } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
}
