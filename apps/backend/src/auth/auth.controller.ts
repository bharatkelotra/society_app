import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  ChangePasswordInput,
  changePasswordSchema,
  CurrentUser,
  LoginInput,
  loginSchema,
  RefreshInput,
  refreshSchema,
} from '@society/shared';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AuthService, ClientInfo } from './auth.service';
import { CurrentUserDecorator, Public } from './decorators';

const clientInfo = (req: Request): ClientInfo => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodValidationPipe(loginSchema)) body: LoginInput, @Req() req: Request) {
    return this.auth.login(body, clientInfo(req));
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body(new ZodValidationPipe(refreshSchema)) body: RefreshInput, @Req() req: Request) {
    return this.auth.refresh(body.refreshToken, clientInfo(req));
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: { refreshToken?: string }, @CurrentUserDecorator() user: CurrentUser) {
    await this.auth.logout(typeof body?.refreshToken === 'string' ? body.refreshToken : undefined, user);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUserDecorator() user: CurrentUser): CurrentUser {
    return user;
  }

  @ApiBearerAuth()
  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordInput,
    @CurrentUserDecorator() user: CurrentUser,
    @Req() req: Request,
  ) {
    await this.auth.changePassword(user, body, clientInfo(req));
  }
}
