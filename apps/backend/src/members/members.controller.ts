import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  AssignMasterInput,
  assignMasterSchema,
  CreateMemberInput,
  createMemberSchema,
  CurrentUser,
  MemberListQuery,
  memberListQuerySchema,
  UpdateMemberInput,
  updateMemberSchema,
} from '@society/shared';
import { CurrentUserDecorator, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { MembersService } from './members.service';

const client = (req: Request) => ({ ip: req.ip });

@ApiTags('members')
@ApiBearerAuth()
@Controller()
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get('members')
  list(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(memberListQuerySchema)) query: MemberListQuery) {
    return this.members.list(user, query);
  }

  @Post('members')
  @Roles('ADMIN')
  create(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(createMemberSchema)) body: CreateMemberInput,
    @Req() req: Request,
  ) {
    return this.members.create(user, body, client(req));
  }

  @Get('members/:id')
  get(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.get(user, id);
  }

  @Put('members/:id')
  @Roles('ADMIN')
  update(
    @CurrentUserDecorator() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateMemberSchema)) body: UpdateMemberInput,
    @Req() req: Request,
  ) {
    return this.members.update(user, id, body, client(req));
  }

  @Post('members/:id/activate')
  @HttpCode(200)
  @Roles('ADMIN')
  activate(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.members.setStatus(user, id, 'ACTIVE', client(req));
  }

  @Post('members/:id/deactivate')
  @HttpCode(200)
  @Roles('ADMIN')
  deactivate(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.members.setStatus(user, id, 'INACTIVE', client(req));
  }

  @Put('members/:id/master')
  @Roles('ADMIN')
  assignMaster(
    @CurrentUserDecorator() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(assignMasterSchema)) body: AssignMasterInput,
    @Req() req: Request,
  ) {
    return this.members.assignMaster(user, id, body, client(req));
  }

  @Get('masters')
  @Roles('ADMIN', 'MASTER_MEMBER')
  masters(@CurrentUserDecorator() user: CurrentUser) {
    return this.members.masters(user);
  }
}
