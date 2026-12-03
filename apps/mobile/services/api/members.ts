import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AssignMasterInput,
  CreateMemberInput,
  CreateUserInput,
  MasterWithMembersDto,
  MemberDetailDto,
  MemberDto,
  Paginated,
  ResetPasswordInput,
  UpdateMemberInput,
  UpdateUserInput,
  UserDto,
} from '@society/shared';
import { api } from './client';

const PAGE_SIZE = 20;

export interface MemberFilters {
  q?: string;
  status?: 'ACTIVE' | 'INACTIVE';
  isMaster?: boolean;
}

const qs = (params: Record<string, string | number | boolean | undefined>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export function useMemberList(filters: MemberFilters) {
  return useInfiniteQuery({
    queryKey: ['members', filters],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api<Paginated<MemberDto>>(`/members${qs({ ...filters, page: pageParam, pageSize: PAGE_SIZE })}`),
    getNextPageParam: (last) => (last.meta.page * last.meta.pageSize < last.meta.total ? last.meta.page + 1 : undefined),
  });
}

export const useMember = (id: string) =>
  useQuery({ queryKey: ['member', id], queryFn: () => api<MemberDetailDto>(`/members/${id}`), enabled: !!id });

export const useMasters = () =>
  useQuery({ queryKey: ['masters'], queryFn: () => api<MasterWithMembersDto[]>('/masters') });

export const useUsers = () => useQuery({ queryKey: ['users'], queryFn: () => api<UserDto[]>('/users') });

/** After any member/user change the lists, details and masters views are all stale. */
function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all(['members', 'member', 'masters', 'users'].map((key) => qc.invalidateQueries({ queryKey: [key] })));
}

export function useCreateMember() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: CreateMemberInput) => api<MemberDto>('/members', { body: input }),
    onSuccess: invalidate,
  });
}

export function useUpdateMember(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: UpdateMemberInput) => api<MemberDto>(`/members/${id}`, { method: 'PUT', body: input }),
    onSuccess: invalidate,
  });
}

export function useSetMemberStatus(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (status: 'ACTIVE' | 'INACTIVE') =>
      api<MemberDto>(`/members/${id}/${status === 'ACTIVE' ? 'activate' : 'deactivate'}`, { method: 'POST', body: {} }),
    onSuccess: invalidate,
  });
}

export function useAssignMaster(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: AssignMasterInput) => api<MemberDetailDto>(`/members/${id}/master`, { method: 'PUT', body: input }),
    onSuccess: invalidate,
  });
}

export function useCreateUser() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: CreateUserInput) => api<UserDto>('/users', { body: input }),
    onSuccess: invalidate,
  });
}

export function useUpdateUser(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: UpdateUserInput) => api<UserDto>(`/users/${id}`, { method: 'PUT', body: input }),
    onSuccess: invalidate,
  });
}

export function useResetPassword(id: string) {
  return useMutation({
    mutationFn: (input: ResetPasswordInput) => api<void>(`/users/${id}/reset-password`, { body: input }),
  });
}
