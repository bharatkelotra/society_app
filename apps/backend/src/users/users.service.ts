import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, RoleCode } from '@prisma/client';
import type { CreateUserInput, CurrentUser, ResetPasswordInput, UpdateUserInput, UserDto } from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

const userInclude = {
  roles: { include: { role: true } },
  member: { select: { id: true, name: true, memberCode: true } },
} as const;

type UserRow = Prisma.UserGetPayload<{ include: typeof userInclude }>;

const toDto = (u: UserRow): UserDto => ({
  id: u.id,
  mobileNumber: u.mobileNumber,
  status: u.status,
  roles: u.roles.map((r) => r.role.code),
  canRecordPayments: u.canRecordPayments,
  mustChangePassword: u.mustChangePassword,
  member: u.member,
  lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
});

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async list(actor: CurrentUser): Promise<UserDto[]> {
    const rows = await this.prisma.user.findMany({
      where: { societyId: actor.societyId },
      include: userInclude,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toDto);
  }

  async create(actor: CurrentUser, input: CreateUserInput, client: { ip?: string | null }): Promise<UserDto> {
    const needsMember = input.roles.some((r) => r !== 'ADMIN');
    if (needsMember && !input.memberId) {
      throw new AppError('member_required', 'Master and General member logins must be linked to a member');
    }
    const passwordHash = await this.passwords.hash(input.temporaryPassword);
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (input.memberId) {
          const member = await tx.member.findFirst({ where: { id: input.memberId, societyId: actor.societyId }, include: { user: true } });
          if (!member) throw new AppError('member_not_found', 'Member not found', HttpStatus.NOT_FOUND);
          if (member.user) throw new AppError('login_exists', 'This member already has a login', HttpStatus.CONFLICT);
          if (member.status !== 'ACTIVE') throw new AppError('member_inactive', 'The member is inactive');
          if (member.mobileNumber !== input.mobileNumber) {
            throw new AppError('mobile_mismatch', "The login mobile number must match the member's mobile number");
          }
        }
        const roles = await tx.role.findMany({ where: { code: { in: input.roles as RoleCode[] } } });
        const created = await tx.user.create({
          data: {
            societyId: actor.societyId,
            mobileNumber: input.mobileNumber,
            passwordHash,
            memberId: input.memberId ?? null,
            mustChangePassword: true,
            canRecordPayments: input.canRecordPayments ?? false,
            roles: { create: roles.map((r) => ({ roleId: r.id })) },
          },
          include: userInclude,
        });
        await this.audit.record(
          { societyId: actor.societyId, actorUserId: actor.id, action: 'user.create', recordType: 'user', recordId: created.id, after: toDto(created), ip: client.ip },
          tx,
        );
        return toDto(created);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('mobile_in_use', 'A login with this mobile number already exists', HttpStatus.CONFLICT, [{ field: 'mobileNumber', issue: 'Already in use' }]);
      }
      throw e;
    }
  }

  async update(actor: CurrentUser, id: string, input: UpdateUserInput, client: { ip?: string | null }): Promise<UserDto> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.require(tx, actor.societyId, id);
      const nextRoles = input.roles ?? before.roles.map((r) => r.role.code);
      const nextStatus = input.status ?? before.status;

      if (nextRoles.some((r) => r !== 'ADMIN') && !before.memberId) {
        throw new AppError('member_required', 'Master and General member logins must be linked to a member');
      }
      const losesAdmin = before.roles.some((r) => r.role.code === 'ADMIN') && before.status === 'ACTIVE' && (!nextRoles.includes('ADMIN') || nextStatus !== 'ACTIVE');
      if (losesAdmin) {
        const otherAdmins = await tx.user.count({
          where: { societyId: actor.societyId, id: { not: id }, status: 'ACTIVE', roles: { some: { role: { code: 'ADMIN' } } } },
        });
        if (otherAdmins === 0) throw new AppError('last_admin', 'The society must keep at least one active admin');
      }

      if (input.roles) {
        const roles = await tx.role.findMany({ where: { code: { in: input.roles as RoleCode[] } } });
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) });
      }
      await tx.user.update({
        where: { id },
        data: { canRecordPayments: input.canRecordPayments, status: input.status },
      });
      if (input.status === 'INACTIVE') {
        await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      const after = await this.require(tx, actor.societyId, id);
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'user.update', recordType: 'user', recordId: id, before: toDto(before), after: toDto(after), ip: client.ip },
        tx,
      );
      return toDto(after);
    });
  }

  async resetPassword(actor: CurrentUser, id: string, input: ResetPasswordInput, client: { ip?: string | null }): Promise<void> {
    const passwordHash = await this.passwords.hash(input.temporaryPassword);
    await this.prisma.$transaction(async (tx) => {
      await this.require(tx, actor.societyId, id);
      await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null } });
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'user.reset_password', recordType: 'user', recordId: id, ip: client.ip },
        tx,
      );
    });
  }

  private async require(tx: Prisma.TransactionClient, societyId: string, id: string) {
    const u = await tx.user.findFirst({ where: { id, societyId }, include: userInclude });
    if (!u) throw new AppError('not_found', 'User not found', HttpStatus.NOT_FOUND);
    return u;
  }
}
