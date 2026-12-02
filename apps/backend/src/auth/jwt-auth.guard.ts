import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { RoleCode } from '@society/shared';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AccessTokenPayload, AuthUser } from './auth.types';
import { IS_PUBLIC } from './decorators';

/**
 * Verifies the bearer token, then re-loads the user from the database on every request so that
 * deactivation or role changes take effect immediately (user base is small, so the cost is negligible).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) throw new UnauthorizedException('Missing token');

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(header.slice(7), {
        secret: this.env.JWT_ACCESS_SECRET,
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { roles: { include: { role: true } } },
    });
    if (!user || user.status !== 'ACTIVE' || user.societyId !== payload.sid) {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const authUser: AuthUser = {
      id: user.id,
      societyId: user.societyId,
      mobile: user.mobileNumber,
      memberId: user.memberId,
      roles: user.roles.map((r) => r.role.code as RoleCode),
      canRecordPayments: user.canRecordPayments,
      mustChangePassword: user.mustChangePassword,
    };
    req.user = authUser;
    return true;
  }
}
