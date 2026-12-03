import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ForecloseLoanInput,
  ForeclosureQuoteDto,
  LoanBatchResultDto,
  LoanDto,
  LoanDueDto,
  LoanPaymentDto,
  LoanPaymentQuoteDto,
  Paginated,
  PaymentStatus,
  SubmitLoanPaymentInput,
} from '@society/shared';
import { api } from './client';

const qs = (params: Record<string, string | number | undefined>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

/** Monthly dues of one loan, oldest first. */
export const useLoanDues = (loanId: string, enabled = true) =>
  useQuery({ queryKey: ['loan-dues', loanId], queryFn: () => api<LoanDueDto[]>(`/loans/${loanId}/dues`), enabled: !!loanId && enabled });

export const useLoanPayments = (filters: { status?: PaymentStatus; loanId?: string; batchId?: string } = {}, enabled = true) =>
  useQuery({
    queryKey: ['loan-payments', filters],
    queryFn: () => api<Paginated<LoanPaymentDto>>(`/loan-payments${qs({ ...filters, pageSize: 100 })}`),
    enabled,
  });

export const useLoanPayment = (id: string) =>
  useQuery({ queryKey: ['loan-payment', id], queryFn: () => api<LoanPaymentDto>(`/loan-payments/${id}`), enabled: !!id });

/** What paying this due costs, calculated by the server (interest, principal, penalty). */
export const useLoanQuote = (dueId: string, paymentDate: string, principalAmount?: string) =>
  useQuery({
    queryKey: ['loan-quote', dueId, paymentDate, principalAmount ?? null],
    queryFn: () => api<LoanPaymentQuoteDto>('/loan-payments/quote', { method: 'POST', body: { dueId, paymentDate, principalAmount } }),
    enabled: !!dueId && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate),
    retry: false,
  });

/** A payment changes the dues, the payment lists and the loan itself (principal owed, status). */
function useInvalidate() {
  const qc = useQueryClient();
  return () => Promise.all(['loan-dues', 'loan-payments', 'loan-payment', 'loans'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

export function useSubmitLoanPayment() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ input, key }: { input: SubmitLoanPaymentInput; key: string }) =>
      api<LoanPaymentDto>('/loan-payments', { body: input, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

export function useLoanPaymentAction(id: string, action: 'approve' | 'reject' | 'cancel' | 'reverse') {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ reason, key, body }: { reason?: string; key: string; body?: Record<string, unknown> }) =>
      api<LoanPaymentDto>(`/loan-payments/${id}/${action}`, {
        method: 'POST',
        body: body ?? (reason ? { reason } : {}),
        idempotencyKey: action === 'cancel' ? undefined : key,
      }),
    onSuccess: invalidate,
  });
}

export function useApproveLoanBatch(batchId: string | null | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ key }: { key: string }) =>
      api<LoanBatchResultDto>(`/loan-payments/batch/${batchId}/approve`, { method: 'POST', body: {}, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

export function useReverseDisbursement(loanId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ reason, key }: { reason: string; key: string }) =>
      api<LoanDto>(`/loans/${loanId}/reverse-disbursement`, { method: 'POST', body: { reason }, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

export function useSetLoanPenalty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (perAccountPerDay: string) =>
      api<unknown>('/settings/loan-penalty', { method: 'PUT', body: { perAccountPerDay } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
}

/** What closing the loan early costs on a date: principal owed + interest + penalty (Admin). */
export const useForeclosureQuote = (loanId: string, paymentDate: string) =>
  useQuery({
    queryKey: ['foreclosure-quote', loanId, paymentDate],
    queryFn: () => api<ForeclosureQuoteDto>(`/loans/${loanId}/foreclosure-quote?paymentDate=${encodeURIComponent(paymentDate)}`),
    enabled: !!loanId && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate),
    retry: false,
  });

export function useForeclose(loanId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ input, key }: { input: ForecloseLoanInput; key: string }) =>
      api<{ loanId: string; totalAmount: string; payments: LoanPaymentDto[] }>(`/loans/${loanId}/foreclose`, { body: input, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}
