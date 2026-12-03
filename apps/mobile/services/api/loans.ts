import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateLoanInput,
  LoanCashPositionDto,
  LoanDetailDto,
  LoanDto,
  LoanStatus,
  Paginated,
  RestructureLoanInput,
} from '@society/shared';
import { api } from './client';

const qs = (params: Record<string, string | number | undefined>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export interface LoanSettings {
  interestRateMonthly: string;
  dueDay: number;
  maxPerAccount: string | null;
  penaltyPerAccountPerDay: string;
}

export const useLoans = (filters: { status?: LoanStatus; memberId?: string } = {}) =>
  useQuery({
    queryKey: ['loans', 'list', filters],
    queryFn: () => api<Paginated<LoanDto>>(`/loans${qs({ ...filters, pageSize: 100 })}`),
  });

export const useLoan = (id: string) =>
  useQuery({ queryKey: ['loans', 'detail', id], queryFn: () => api<LoanDetailDto>(`/loans/${id}`), enabled: !!id });

/** Cash the society has right now (Admin only). */
export const useLoanCash = (enabled = true) =>
  useQuery({ queryKey: ['loans', 'cash'], queryFn: () => api<LoanCashPositionDto>('/loans/cash-position'), enabled });

export const useLoanSettings = (enabled = true) =>
  useQuery({ queryKey: ['settings', 'loans'], queryFn: () => api<LoanSettings>('/settings/loans'), enabled });

/** Any loan change can change the list, the loan itself and the cash position. */
function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['loans'] });
}

export function useCreateLoan() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ input, key }: { input: CreateLoanInput; key: string }) => api<LoanDto>('/loans', { body: input, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

export function useLoanAction(id: string, action: 'approve' | 'reject' | 'cancel' | 'disburse') {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ reason, key }: { reason?: string; key: string }) =>
      api<LoanDto>(`/loans/${id}/${action}`, { method: 'POST', body: reason ? { reason } : {}, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

export function useRestructureLoan(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ input, key }: { input: RestructureLoanInput; key: string }) =>
      api<LoanDetailDto>(`/loans/${id}/restructure`, { method: 'POST', body: input, idempotencyKey: key }),
    onSuccess: invalidate,
  });
}

export function useSetLoanInterest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ratePercent: string) => api<LoanSettings>('/settings/loan-interest', { method: 'PUT', body: { ratePercent } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
}

export function useSetLoanLimit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (amountPerAccount: string | null) => api<LoanSettings>('/settings/loan-limit', { method: 'PUT', body: { amountPerAccount } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
}
