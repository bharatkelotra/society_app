import { HttpStatus, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import type { AuthTokens, ChangePasswordInput, CurrentUser, LoginInput } from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AccessTokenPayload } from './auth.types';
import { PasswordService } from './password.service';

export interface ClientInfo {
  ip?: string | null;
  userAgent?: string | null;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const INVALID = () => new UnauthorizedException('Invalid mobile number or password');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async login(input: LoginInput, client: ClientInfo): Promise<AuthTokens> {
    const user = await this.prisma.user.findFirst({ where: { mobileNumber: input.mobile } });

    if (!user || user.status !== 'ACTIVE') {
      await this.passwords.burn(input.password);
      throw INVALID();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppError(
        'account_locked',
        'Too many failed attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const ok = await this.passwords.verify(user.passwordHash, input.password);
    if (!ok) {
      const failures = user.failedLoginCount + 1;
      const lock = failures >= this.env.LOGIN_MAX_FAILURES;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: lock ? 0 : failures,
          lockedUntil: lock ? new Date(Date.now() + this.env.LOGIN_LOCK_MINUTES * 60_000) : null,
        },
      });
      await this.audit.record({
        societyId: user.societyId,
        actorUserId: user.id,
        action: lock ? 'auth.locked' : 'auth.login_failed',
        recordType: 'user',
        recordId: user.id,
        ip: client.ip,
        userAgent: client.userAgent,
      });
      throw INVALID();
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    await this.audit.record({
      societyId: user.societyId,
      actorUserId: user.id,
      action: 'auth.login',
      recordType: 'user',
      recordId: user.id,
      ip: client.ip,
      userAgent: client.userAgent,
    });
    return this.issueTokens(user.id, user.societyId, randomUUID(), client.userAgent ?? undefined);
  }

  /** Rotates the refresh token. Re-use of an already-rotated token revokes the whole login chain. */
  async refresh(refreshToken: string, client: ClientInfo): Promise<AuthTokens> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: true },
    });
    if (!stored) throw new UnauthorizedException('Invalid refresh token');

    if (stored.revokedAt) {
      // Possible token theft: kill every token issued in this chain.
      await this.prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record({
        societyId: stored.user.societyId,
        actorUserId: stored.userId,
        action: 'auth.refresh_reuse_detected',
        recordType: 'user',
        recordId: stored.userId,
        ip: client.ip,
        userAgent: client.userAgent,
      });
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (stored.expiresAt < new Date() || stored.user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    await this.prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
    return this.issueTokens(stored.userId, stored.user.societyId, stored.familyId, client.userAgent ?? undefined);
  }

  async logout(refreshToken: string | undefined, user: CurrentUser): Promise<void> {
    if (refreshToken) {
      const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
      if (stored && stored.userId === user.id) {
        await this.prisma.refreshToken.updateMany({
          where: { familyId: stored.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    }
    await this.audit.record({
      societyId: user.societyId,
      actorUserId: user.id,
      action: 'auth.logout',
      recordType: 'user',
      recordId: user.id,
    });
  }

  async changePassword(user: CurrentUser, input: ChangePasswordInput, client: ClientInfo): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await this.passwords.verify(row.passwordHash, input.currentPassword))) {
      throw new AppError('invalid_password', 'Current password is incorrect', HttpStatus.BAD_REQUEST);
    }
    if (input.currentPassword === input.newPassword) {
      throw new AppError('password_unchanged', 'New password must differ from the current one', HttpStatus.BAD_REQUEST);
    }
    const passwordHash = await this.passwords.hash(input.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false } });
      // Sign out all devices after a password change.
      await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(
        {
          societyId: user.societyId,
          actorUserId: user.id,
          action: 'auth.change_password',
          recordType: 'user',
          recordId: user.id,
          ip: client.ip,
          userAgent: client.userAgent,
        },
        tx,
      );
    });
  }

  private async issueTokens(
    userId: string,
    societyId: string,
    familyId: string,
    deviceInfo?: string,
  ): Promise<AuthTokens> {
    const payload: AccessTokenPayload = { sub: userId, sid: societyId };
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.env.JWT_ACCESS_SECRET,
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      algorithm: 'HS256',
    });
    const refreshToken = randomBytes(48).toString('base64url');
    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
        deviceInfo: deviceInfo?.slice(0, 200),
      },
    });
    return { accessToken, refreshToken, expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS };
  }
}
