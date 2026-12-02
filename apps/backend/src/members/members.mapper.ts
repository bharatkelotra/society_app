import type { MemberDto, MemberRelationshipDto } from '@society/shared';
import { toYmd } from '../common/dates';

export const memberInclude = {
  master: { select: { id: true, name: true, memberCode: true } },
  user: { select: { id: true } },
} as const;

type MemberRow = {
  id: string;
  memberCode: string;
  name: string;
  mobileNumber: string;
  joiningDate: Date;
  status: 'ACTIVE' | 'INACTIVE';
  isMaster: boolean;
  master: { id: string; name: string; memberCode: string } | null;
  user: { id: string } | null;
};

export const toMemberDto = (m: MemberRow): MemberDto => ({
  id: m.id,
  memberCode: m.memberCode,
  name: m.name,
  mobileNumber: m.mobileNumber,
  joiningDate: toYmd(m.joiningDate),
  status: m.status,
  isMaster: m.isMaster,
  master: m.master,
  hasLogin: !!m.user,
});

export const toRelationshipDto = (r: {
  id: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  master: { id: string; name: string; memberCode: string };
}): MemberRelationshipDto => ({
  id: r.id,
  master: r.master,
  effectiveFrom: toYmd(r.effectiveFrom),
  effectiveTo: r.effectiveTo ? toYmd(r.effectiveTo) : null,
});
