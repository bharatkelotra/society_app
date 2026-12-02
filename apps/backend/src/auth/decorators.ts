import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { RoleCode } from '@society/shared';
import type { AuthUser } from './auth.types';

export const IS_PUBLIC = 'isPublic';
export const ROLES_KEY = 'roles';

/** Endpoint needs no authentication (login, refresh, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Endpoint requires at least one of the given roles. No @Roles = any authenticated user. */
export const Roles = (...roles: RoleCode[]) => SetMetadata(ROLES_KEY, roles);

export const CurrentUserDecorator = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest().user as AuthUser;
});
