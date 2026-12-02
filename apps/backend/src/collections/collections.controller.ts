import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CollectionListQuery,
  collectionListQuerySchema,
  CurrentUser,
  GenerateCollectionsInput,
  generateCollectionsSchema,
  MemberCollectionsQuery,
  memberCollectionsQuerySchema,
  SetContributionRateInput,
  setContributionRateSchema,
  SetDueDayInput,
  setDueDaySchema,
  SetPenaltyInput,
  setPenaltySchema,
} from '@society/shared';
import { CurrentUserDecorator, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CollectionSettingsService } from './collection-settings.service';
import { CollectionsService } from './collections.service';

@ApiTags('collections')
@ApiBearerAuth()
@Controller()
export class CollectionsController {
  constructor(
    private readonly collections: CollectionsService,
    private readonly settings: CollectionSettingsService,
  ) {}

  /** Dues of one month with a summary. Admin: everyone; Master: self + assigned members; Member: own. */
  @Get('collections')
  list(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(collectionListQuerySchema)) query: CollectionListQuery) {
    return this.collections.list(user, query);
  }

  @Post('collections/generate')
  @HttpCode(200)
  @Roles('ADMIN')
  generate(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(generateCollectionsSchema)) body: GenerateCollectionsInput,
    @Req() req: Request,
  ) {
    return this.collections.generate(user, body.month, { ip: req.ip });
  }

  /** A member's own dues over their most recent months. */
  @Get('members/:memberId/collections')
  forMember(
    @CurrentUserDecorator() user: CurrentUser,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Query(new ZodValidationPipe(memberCollectionsQuerySchema)) query: MemberCollectionsQuery,
  ) {
    return this.collections.forMember(user, memberId, query.months);
  }

  @Get('settings/collections')
  @Roles('ADMIN')
  getSettings(@CurrentUserDecorator() user: CurrentUser) {
    return this.settings.get(user.societyId);
  }

  @Put('settings/contribution-rate')
  @Roles('ADMIN')
  setRate(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(setContributionRateSchema)) body: SetContributionRateInput,
    @Req() req: Request,
  ) {
    return this.settings.setRate(user, body, { ip: req.ip });
  }

  @Put('settings/penalty')
  @Roles('ADMIN')
  setPenalty(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(setPenaltySchema)) body: SetPenaltyInput,
    @Req() req: Request,
  ) {
    return this.settings.setPenaltyPerDay(user, body.perDay, { ip: req.ip });
  }

  @Put('settings/due-day')
  @Roles('ADMIN')
  setDueDay(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(setDueDaySchema)) body: SetDueDayInput,
    @Req() req: Request,
  ) {
    return this.settings.setDueDay(user, body.day, { ip: req.ip });
  }
}
