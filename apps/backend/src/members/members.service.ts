import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AssignMasterInput,
  CreateMemberInput,
  CurrentUser,
  MasterWithMembersDto,
  MemberDetailDto,
  MemberDto,
  MemberListQuery,
  Paginated,
  UpdateMemberInput,
} from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { toDate, toYmd } from '../common/dates';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { memberInclude, toMemberDto, toRelationshipDto } from './members.mapper';

const notFound = () => new AppError('not_found', 'Member not found', HttpStatus.NOT_FOUND);

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Which members a user may see (specs/04-api-spec.md "Authorization rules"):
   * Admin = everyone; Master = self + members currently assigned to them; General = self only.
   * Out-of-scope records are reported as 404 so their existence is not leaked.
   */
  scopeWhere(user: CurrentUser): Prisma.MemberWhereInput {
    const base: Prisma.MemberWhereInput = { societyId: user.societyId };
    if (user.roles.includes('ADMIN')) return base;
    if (!user.memberId) return { ...base, id: { in: [] } };
    const ors: Prisma.MemberWhereInput[] = [{ id: user.memberId }];
    if (user.roles.includes('MASTER_MEMBER')) ors.push({ masterMemberId: user.memberId });
    return { ...base, OR: ors };
  }

  async list(user: CurrentUser, query: MemberListQuery): Promise<Paginated<MemberDto>> {
    const and: Prisma.MemberWhereInput[] = [this.scopeWhere(user)];
    if (query.status) and.push({ status: query.status });
    if (query.masterId) and.push({ masterMemberId: query.masterId });
    if (query.isMaster !== undefined) and.push({ isMaster: query.isMaster });
    if (query.q) {
      and.push({
        OR: [
          { name: { contains: query.q, mode: 'insensitive' } },
          { memberCode: { contains: query.q, mode: 'insensitive' } },
          { mobileNumber: { contains: query.q } },
        ],
      });
    }
    const where: Prisma.MemberWhereInput = { AND: and };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.member.count({ where }),
      this.prisma.member.findMany({
        where,
        include: memberInclude,
        orderBy: [{ memberCode: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { data: rows.map(toMemberDto), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  async get(user: CurrentUser, id: string): Promise<MemberDetailDto> {
    const row = await this.prisma.member.findFirst({
      where: { AND: [this.scopeWhere(user), { id }] },
      include: {
        ...memberInclude,
        relationships: {
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
          include: { master: { select: { id: true, name: true, memberCode: true } } },
        },
      },
    });
    if (!row) throw notFound();
    return { ...toMemberDto(row), relationships: row.relationships.map(toRelationshipDto) };
  }

  async create(actor: CurrentUser, input: CreateMemberInput, client: { ip?: string | null }): Promise<MemberDto> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          if (input.masterMemberId) await this.requireValidMaster(tx, actor.societyId, input.masterMemberId, null);
          const memberCode = input.memberCode ?? (await this.nextMemberCode(tx, actor.societyId));
          const created = await tx.member.create({
            data: {
              societyId: actor.societyId,
              memberCode,
              name: input.name,
              mobileNumber: input.mobileNumber,
              joiningDate: toDate(input.joiningDate),
              isMaster: input.isMaster ?? false,
              masterMemberId: input.masterMemberId ?? null,
            },
            include: memberInclude,
          });
          if (input.masterMemberId) {
            await tx.memberRelationship.create({
              data: {
                societyId: actor.societyId,
                memberId: created.id,
                masterMemberId: input.masterMemberId,
                effectiveFrom: toDate(input.joiningDate),
                createdBy: actor.id,
              },
            });
            await tx.member.update({ where: { id: input.masterMemberId }, data: { isMaster: true } });
          }
          await this.audit.record(
            { societyId: actor.societyId, actorUserId: actor.id, action: 'member.create', recordType: 'member', recordId: created.id, after: toMemberDto(created), ip: client.ip },
            tx,
          );
          return toMemberDto(created);
        });
      } catch (e) {
        // A generated code can collide with a concurrent create: retry with a fresh code.
        if (this.isUnique(e, 'member_code') && !input.memberCode && attempt < 2) continue;
        throw this.translateUnique(e);
      }
    }
    throw new AppError('conflict', 'Could not allocate a member code, please retry', HttpStatus.CONFLICT);
  }

  async update(actor: CurrentUser, id: string, input: UpdateMemberInput, client: { ip?: string | null }): Promise<MemberDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const before = await this.requireMember(tx, actor.societyId, id);
        if (input.isMaster === false && before.isMaster) {
          const assigned = await tx.member.count({ where: { masterMemberId: id, status: 'ACTIVE' } });
          if (assigned > 0) {
            throw new AppError('master_has_active_members', 'This member is the master of active members; reassign them first');
          }
        }
        const updated = await tx.member.update({
          where: { id },
          data: {
            name: input.name,
            mobileNumber: input.mobileNumber,
            joiningDate: input.joiningDate ? toDate(input.joiningDate) : undefined,
            isMaster: input.isMaster,
          },
          include: memberInclude,
        });
        if (input.mobileNumber && input.mobileNumber !== before.mobileNumber && before.user) {
          // The login id is the mobile number: keep it in step with the member record.
          await tx.user.update({ where: { id: before.user.id }, data: { mobileNumber: input.mobileNumber } });
        }
        await this.audit.record(
          { societyId: actor.societyId, actorUserId: actor.id, action: 'member.update', recordType: 'member', recordId: id, before: toMemberDto(before), after: toMemberDto(updated), ip: client.ip },
          tx,
        );
        return toMemberDto(updated);
      });
    } catch (e) {
      throw this.translateUnique(e);
    }
  }

  async setStatus(actor: CurrentUser, id: string, status: 'ACTIVE' | 'INACTIVE', client: { ip?: string | null }): Promise<MemberDto> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.requireMember(tx, actor.societyId, id);
      if (before.status === status) return toMemberDto(before);
      if (status === 'INACTIVE') {
        const activeAssigned = await tx.member.count({ where: { masterMemberId: id, status: 'ACTIVE' } });
        if (activeAssigned > 0) {
          throw new AppError('master_has_active_members', 'This member is the master of active members; reassign them first');
        }
      }
      const updated = await tx.member.update({ where: { id }, data: { status }, include: memberInclude });
      if (status === 'INACTIVE' && before.user) {
        // A deactivated member can no longer sign in. Re-activating the member does not re-enable the login automatically.
        await tx.user.update({ where: { id: before.user.id }, data: { status: 'INACTIVE' } });
        await tx.refreshToken.updateMany({ where: { userId: before.user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: status === 'ACTIVE' ? 'member.activate' : 'member.deactivate', recordType: 'member', recordId: id, before: { status: before.status }, after: { status }, ip: client.ip },
        tx,
      );
      return toMemberDto(updated);
    });
  }

  /**
   * Reassign (or clear) a member's master. History is kept in member_relationships with
   * effective_from inclusive / effective_to EXCLUSIVE, and members.master_member_id mirrors the open row.
   */
  async assignMaster(actor: CurrentUser, id: string, input: AssignMasterInput, client: { ip?: string | null }): Promise<MemberDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      // Serialize concurrent reassignments of the same member.
      await tx.$queryRaw`SELECT id FROM members WHERE id = ${id}::uuid FOR UPDATE`;
      const member = await this.requireMember(tx, actor.societyId, id);
      const open = await tx.memberRelationship.findFirst({ where: { memberId: id, effectiveTo: null } });
      const effectiveFrom = toDate(input.effectiveFrom);

      if ((open?.masterMemberId ?? null) === input.masterMemberId) {
        throw new AppError('no_change', 'The member already has this master', HttpStatus.CONFLICT);
      }
      if (input.masterMemberId) await this.requireValidMaster(tx, actor.societyId, input.masterMemberId, id);
      if (open && effectiveFrom < open.effectiveFrom) {
        throw new AppError(
          'effective_date_before_current',
          `Effective date cannot be before the current assignment started (${toYmd(open.effectiveFrom)})`,
        );
      }

      if (open) await tx.memberRelationship.update({ where: { id: open.id }, data: { effectiveTo: effectiveFrom } });
      if (input.masterMemberId) {
        await tx.memberRelationship.create({
          data: { societyId: actor.societyId, memberId: id, masterMemberId: input.masterMemberId, effectiveFrom, createdBy: actor.id },
        });
        await tx.member.update({ where: { id: input.masterMemberId }, data: { isMaster: true } });
      }
      await tx.member.update({ where: { id }, data: { masterMemberId: input.masterMemberId } });

      await this.audit.record(
        {
          societyId: actor.societyId,
          actorUserId: actor.id,
          action: 'member.assign_master',
          recordType: 'member',
          recordId: id,
          before: { masterMemberId: member.masterMemberId },
          after: { masterMemberId: input.masterMemberId, effectiveFrom: input.effectiveFrom },
          ip: client.ip,
        },
        tx,
      );
    });
    return this.get(actor, id);
  }

  /** Masters with the members currently assigned to them. Admin sees all masters; a master sees only themselves. */
  async masters(user: CurrentUser): Promise<MasterWithMembersDto[]> {
    const isAdmin = user.roles.includes('ADMIN');
    const where: Prisma.MemberWhereInput = isAdmin
      ? { societyId: user.societyId, isMaster: true }
      : { societyId: user.societyId, id: { in: user.memberId ? [user.memberId] : [] }, isMaster: true };
    const masters = await this.prisma.member.findMany({
      where,
      include: { ...memberInclude, assigned: { include: memberInclude, orderBy: { memberCode: 'asc' } } },
      orderBy: { memberCode: 'asc' },
    });
    return masters.map((m) => ({ master: toMemberDto(m), members: m.assigned.map(toMemberDto) }));
  }

  // ---------- helpers ----------

  private async requireMember(tx: Prisma.TransactionClient, societyId: string, id: string) {
    const m = await tx.member.findFirst({ where: { id, societyId }, include: memberInclude });
    if (!m) throw notFound();
    return m;
  }

  /** A master must exist in the same society, be active, and not be the member itself. */
  private async requireValidMaster(tx: Prisma.TransactionClient, societyId: string, masterId: string, memberId: string | null) {
    if (memberId && masterId === memberId) {
      throw new AppError('self_master', 'A member cannot be their own master');
    }
    const master = await tx.member.findFirst({ where: { id: masterId, societyId } });
    if (!master) throw new AppError('master_not_found', 'Master member not found', HttpStatus.NOT_FOUND);
    if (master.status !== 'ACTIVE') throw new AppError('master_inactive', 'The master member is inactive');
  }

  private async nextMemberCode(tx: Prisma.TransactionClient, societyId: string): Promise<string> {
    const last = await tx.member.findFirst({
      where: { societyId, memberCode: { startsWith: 'M' } },
      orderBy: { memberCode: 'desc' },
      select: { memberCode: true },
    });
    const n = last && /^M\d+$/.test(last.memberCode) ? parseInt(last.memberCode.slice(1), 10) + 1 : 1;
    return `M${String(n).padStart(4, '0')}`;
  }

  private isUnique(e: unknown, field: string): boolean {
    return (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === 'P2002' &&
      JSON.stringify(e.meta?.target ?? '').includes(field)
    );
  }

  private translateUnique(e: unknown): unknown {
    if (this.isUnique(e, 'mobile_number')) {
      return new AppError('mobile_in_use', 'Another member already uses this mobile number', HttpStatus.CONFLICT, [{ field: 'mobileNumber', issue: 'Already in use' }]);
    }
    if (this.isUnique(e, 'member_code')) {
      return new AppError('member_code_in_use', 'This member code is already in use', HttpStatus.CONFLICT, [{ field: 'memberCode', issue: 'Already in use' }]);
    }
    return e;
  }
}
