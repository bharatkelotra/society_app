import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CancelLoanInput,
  cancelLoanSchema,
  CreateLoanInput,
  createLoanSchema,
  CurrentUser,
  DisburseLoanInput,
  disburseLoanSchema,
  LoanListQuery,
  loanListQuerySchema,
  RejectLoanInput,
  rejectLoanSchema,
  RestructureLoanInput,
  restructureLoanSchema,
  SetLoanInterestInput,
  setLoanInterestSchema,
  UpdateLoanInput,
  updateLoanSchema,
} from '@society/shared';
import { CurrentUserDecorator, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Idempotent } from '../idempotency/idempotency.interceptor';
import { LoanSettingsService } from './loan-settings.service';
import { LoansService } from './loans.service';

const client = (req: Request) => ({ ip: req.ip });
const id = () => Param('id', ParseUUIDPipe);

@ApiTags('loans')
@ApiBearerAuth()
@Controller()
export class LoansController {
  constructor(
    private readonly loans: LoansService,
    private readonly settings: LoanSettingsService,
  ) {}

  /** Loans in the caller's scope. Admin: all; Master: their members', their own and ones they are responsible for; member: own. */
  @Get('loans')
  list(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(loanListQuerySchema)) query: LoanListQuery) {
    return this.loans.list(user, query);
  }

  /** Cash the society has right now (ledger balance). Shown to the Admin before disbursing. */
  @Get('loans/cash-position')
  @Roles('ADMIN')
  cash(@CurrentUserDecorator() user: CurrentUser) {
    return this.loans.cashPosition(user.societyId);
  }

  @Get('loans/:id')
  get(@CurrentUserDecorator() user: CurrentUser, @id() loanId: string) {
    return this.loans.get(user, loanId);
  }

  @Post('loans')
  @Idempotent()
  @Roles('ADMIN')
  create(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(createLoanSchema)) body: CreateLoanInput, @Req() req: Request) {
    return this.loans.create(user, body, client(req));
  }

  @Put('loans/:id')
  @Roles('ADMIN')
  update(
    @CurrentUserDecorator() user: CurrentUser,
    @id() loanId: string,
    @Body(new ZodValidationPipe(updateLoanSchema)) body: UpdateLoanInput,
    @Req() req: Request,
  ) {
    return this.loans.update(user, loanId, body, client(req));
  }

  @Post('loans/:id/approve')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  approve(@CurrentUserDecorator() user: CurrentUser, @id() loanId: string, @Req() req: Request) {
    return this.loans.approve(user, loanId, client(req));
  }

  @Post('loans/:id/reject')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  reject(
    @CurrentUserDecorator() user: CurrentUser,
    @id() loanId: string,
    @Body(new ZodValidationPipe(rejectLoanSchema)) body: RejectLoanInput,
    @Req() req: Request,
  ) {
    return this.loans.reject(user, loanId, body, client(req));
  }

  @Post('loans/:id/cancel')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  cancel(
    @CurrentUserDecorator() user: CurrentUser,
    @id() loanId: string,
    @Body(new ZodValidationPipe(cancelLoanSchema)) body: CancelLoanInput,
    @Req() req: Request,
  ) {
    return this.loans.cancel(user, loanId, body, client(req));
  }

  @Post('loans/:id/disburse')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  disburse(
    @CurrentUserDecorator() user: CurrentUser,
    @id() loanId: string,
    @Body(new ZodValidationPipe(disburseLoanSchema)) body: DisburseLoanInput,
    @Req() req: Request,
  ) {
    return this.loans.disburse(user, loanId, body, client(req));
  }

  @Post('loans/:id/restructure')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  restructure(
    @CurrentUserDecorator() user: CurrentUser,
    @id() loanId: string,
    @Body(new ZodValidationPipe(restructureLoanSchema)) body: RestructureLoanInput,
    @Req() req: Request,
  ) {
    return this.loans.restructure(user, loanId, body, client(req));
  }

  @Get('settings/loans')
  @Roles('ADMIN')
  getSettings(@CurrentUserDecorator() user: CurrentUser) {
    return this.settings.get(user.societyId);
  }

  @Put('settings/loan-interest')
  @Roles('ADMIN')
  setInterest(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(setLoanInterestSchema)) body: SetLoanInterestInput,
    @Req() req: Request,
  ) {
    return this.settings.setInterestRate(user, body.ratePercent, client(req));
  }
}
