import { useQuery } from '@tanstack/react-query';
import type { DashboardDto, MemberHistoryDto, ReportTableDto } from '@society/shared';
import { api } from './client';

export type ReportKind = 'monthly' | 'annual' | 'members' | 'loans' | 'emi' | 'masters';

export const useDashboard = () => useQuery({ queryKey: ['dashboard'], queryFn: () => api<DashboardDto>('/dashboard') });

const query = (p: { month?: string; year?: string; status?: string }) => {
  const parts = Object.entries(p).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export const useReport = (kind: ReportKind, p: { month?: string; year?: string; status?: string }, enabled = true) =>
  useQuery({ queryKey: ['reports', kind, p], queryFn: () => api<ReportTableDto>(`/reports/${kind}${query(p)}`), enabled, retry: false });

export const useMemberHistory = (memberId: string, enabled = true) =>
  useQuery({ queryKey: ['member-history', memberId], queryFn: () => api<MemberHistoryDto>(`/members/${memberId}/transactions`), enabled: !!memberId && enabled });
