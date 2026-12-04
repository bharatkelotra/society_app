import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationDto, Paginated, ReceiptDto, ReminderRunDto } from '@society/shared';
import { api } from './client';

export const useReceipts = (filters: { memberId?: string } = {}) =>
  useQuery({
    queryKey: ['receipts', filters],
    queryFn: () => api<Paginated<ReceiptDto>>(`/receipts?pageSize=100${filters.memberId ? `&memberId=${filters.memberId}` : ''}`),
  });

export const useReceipt = (id: string) => useQuery({ queryKey: ['receipt', id], queryFn: () => api<ReceiptDto>(`/receipts/${id}`), enabled: !!id });

/** The receipt of one payment (collection or loan), if it has been confirmed. */
export const useReceiptOfPayment = (paymentId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['receipt-of-payment', paymentId],
    queryFn: async () => (await api<Paginated<ReceiptDto>>(`/receipts?paymentId=${paymentId}`)).data[0] ?? null,
    enabled: !!paymentId && enabled,
  });

export const useNotifications = () =>
  useQuery({ queryKey: ['notifications'], queryFn: () => api<Paginated<NotificationDto> & { unread: number }>('/notifications?pageSize=100') });

/** Polled every minute so the badge stays current while the app is open. */
export const useUnreadCount = () =>
  useQuery({ queryKey: ['notifications-unread'], queryFn: () => api<{ unread: number }>('/notifications/unread-count'), refetchInterval: 60_000 });

function useRefreshNotifications() {
  const qc = useQueryClient();
  return () => Promise.all(['notifications', 'notifications-unread'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

export function useMarkRead() {
  const refresh = useRefreshNotifications();
  return useMutation({ mutationFn: (id: string) => api<NotificationDto>(`/notifications/${id}/read`, { method: 'POST', body: {} }), onSuccess: refresh });
}

export function useMarkAllRead() {
  const refresh = useRefreshNotifications();
  return useMutation({ mutationFn: () => api<{ marked: number }>('/notifications/read-all', { method: 'POST', body: {} }), onSuccess: refresh });
}

export function useRunReminders() {
  const refresh = useRefreshNotifications();
  return useMutation({ mutationFn: () => api<ReminderRunDto>('/notifications/reminders/run', { method: 'POST', body: {} }), onSuccess: refresh });
}
