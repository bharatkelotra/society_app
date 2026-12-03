import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { OpeningBalanceDto, SetOpeningBalanceInput } from '@society/shared';
import { api } from './client';

export const useOpeningBalance = () =>
  useQuery({ queryKey: ['opening-balance'], queryFn: () => api<OpeningBalanceDto>('/society/opening-balance') });

export function useSetOpeningBalance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SetOpeningBalanceInput) => api<OpeningBalanceDto>('/society/opening-balance', { method: 'PUT', body: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['opening-balance'] });
      void qc.invalidateQueries({ queryKey: ['loans', 'cash'] });
    },
  });
}
