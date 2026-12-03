import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdjustmentInput,
  BalanceDto,
  CreateExpenseInput,
  ExpenseCategoryDto,
  ExpenseDto,
  ExpenseStatus,
  LedgerEntryDto,
  LedgerTypeName,
  OtherEntryInput,
  Paginated,
  ReconciliationDto,
  SnapshotDto,
} from '@society/shared';
import { api } from './client';

const money = ['balance', 'expenses', 'expense', 'ledger', 'reconciliation', 'opening-balance', 'loans'];
function useRefreshMoney() {
  const qc = useQueryClient();
  return () => Promise.all(money.map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

export const useBalance = () => useQuery({ queryKey: ['balance'], queryFn: () => api<BalanceDto>('/society/balance') });

/** Runs on demand; never cached for long because the Admin presses it to check the books. */
export const useReconciliation = (enabled: boolean) =>
  useQuery({ queryKey: ['reconciliation'], queryFn: () => api<ReconciliationDto>('/society/reconciliation'), enabled, staleTime: 0, gcTime: 0 });

export const useLedger = (filters: { type?: LedgerTypeName; direction?: 'IN' | 'OUT' }) =>
  useQuery({
    queryKey: ['ledger', filters],
    queryFn: () => {
      const p = new URLSearchParams({ pageSize: '100' });
      if (filters.type) p.set('type', filters.type);
      if (filters.direction) p.set('direction', filters.direction);
      return api<Paginated<LedgerEntryDto>>(`/ledger?${p.toString()}`);
    },
  });

export const useExpenseCategories = () => useQuery({ queryKey: ['expenses', 'categories'], queryFn: () => api<ExpenseCategoryDto[]>('/expense-categories') });

export function useSaveCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: string; name?: string; active?: boolean }) =>
      v.id ? api<ExpenseCategoryDto>(`/expense-categories/${v.id}`, { method: 'PATCH', body: { name: v.name, active: v.active } }) : api<ExpenseCategoryDto>('/expense-categories', { body: { name: v.name } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['expenses', 'categories'] }),
  });
}

export const useExpenses = (status?: ExpenseStatus) =>
  useQuery({ queryKey: ['expenses', 'list', status ?? null], queryFn: () => api<Paginated<ExpenseDto>>(`/expenses?pageSize=100${status ? `&status=${status}` : ''}`) });

export const useExpense = (id: string) => useQuery({ queryKey: ['expense', id], queryFn: () => api<ExpenseDto>(`/expenses/${id}`), enabled: !!id });

export function useCreateExpense() {
  const refresh = useRefreshMoney();
  return useMutation({
    mutationFn: ({ input, key }: { input: CreateExpenseInput; key: string }) => api<ExpenseDto>('/expenses', { body: input, idempotencyKey: key }),
    onSuccess: refresh,
  });
}

export function useReverseExpense(id: string) {
  const refresh = useRefreshMoney();
  return useMutation({
    mutationFn: (reason: string) => api<ExpenseDto>(`/expenses/${id}/reverse`, { body: { reason }, idempotencyKey: `rev-${id}-${Date.now()}` }),
    onSuccess: refresh,
  });
}

export function useAddOtherEntry() {
  const refresh = useRefreshMoney();
  return useMutation({
    mutationFn: ({ kind, input, key }: { kind: 'other-income' | 'other-payment' | 'adjustments'; input: OtherEntryInput | AdjustmentInput; key: string }) =>
      api<LedgerEntryDto>(`/ledger/${kind}`, { body: input, idempotencyKey: key }),
    onSuccess: refresh,
  });
}

export function useReverseEntry() {
  const refresh = useRefreshMoney();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api<LedgerEntryDto>(`/ledger/${id}/reverse`, { body: { reason }, idempotencyKey: `rev-${id}-${Date.now()}` }),
    onSuccess: refresh,
  });
}

export const useSnapshots = () => useQuery({ queryKey: ['snapshots'], queryFn: () => api<SnapshotDto[]>('/snapshots') });

export function useGenerateSnapshot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ month, key }: { month: string; key: string }) => api<SnapshotDto>('/snapshots/generate', { body: { month }, idempotencyKey: key }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['snapshots'] }),
  });
}
