import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser, SetOpeningBalanceInput, setOpeningBalanceSchema } from '@society/shared';
import { CurrentUserDecorator, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { OpeningBalanceService } from './opening-balance.service';

@ApiTags('ledger')
@ApiBearerAuth()
@Controller('society/opening-balance')
export class OpeningBalanceController {
  constructor(private readonly service: OpeningBalanceService) {}

  @Get()
  get(@CurrentUserDecorator() user: CurrentUser) {
    return this.service.get(user.societyId);
  }

  /** Set the starting cash, or correct it later (the old entry is reversed, never edited). */
  @Put()
  @Roles('ADMIN')
  set(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(setOpeningBalanceSchema)) body: SetOpeningBalanceInput,
    @Req() req: Request,
  ) {
    return this.service.set(user, body, { ip: req.ip });
  }
}
