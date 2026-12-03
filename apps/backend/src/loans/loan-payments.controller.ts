import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  ApproveLoanPaymentInput,
  approveLoanPaymentSchema,
  CurrentUser,
  ForecloseLoanInput,
  forecloseLoanSchema,
  foreclosureQuoteQuerySchema,
  ForeclosureQuoteQuery,
  LoanPaymentListQuery,
  loanPaymentListQuerySchema,
  QuoteLoanPaymentInput,
  quoteLoanPaymentSchema,
  RejectLoanPaymentInput,
  rejectLoanPaymentSchema,
  reverseLoanPaymentSchema,
  SubmitLoanBatchInput,
  submitLoanBatchSchema,
  SubmitLoanPaymentInput,
  submitLoanPaymentSchema,
} from '@society/shared';
import { CurrentUserDecorator, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Idempotent } from '../idempotency/idempotency.interceptor';
import { LoanPaymentsService } from './loan-payments.service';

const client = (req: Request) => ({ ip: req.ip });
const id = () => Param('id', ParseUUIDPipe);

/** Monthly loan payments. Only the Admin reviews (D-053 rules apply to loans too, D-071). */
@ApiTags('loan-payments')
@ApiBearerAuth()
@Controller('loan-payments')
export class LoanPaymentsController {
  constructor(private readonly payments: LoanPaymentsService) {}

  @Post()
  @Idempotent()
  submit(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(submitLoanPaymentSchema)) body: SubmitLoanPaymentInput, @Req() req: Request) {
    return this.payments.submit(user, body, client(req));
  }

  @Post('quote')
  @HttpCode(200)
  quote(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(quoteLoanPaymentSchema)) body: QuoteLoanPaymentInput) {
    return this.payments.quote(user, body);
  }

  @Post('batch')
  @Idempotent()
  @Roles('ADMIN', 'MASTER_MEMBER')
  submitBatch(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(submitLoanBatchSchema)) body: SubmitLoanBatchInput, @Req() req: Request) {
    return this.payments.submitBatch(user, body, client(req));
  }

  @Post('batch/:batchId/approve')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  approveBatch(@CurrentUserDecorator() user: CurrentUser, @Param('batchId', ParseUUIDPipe) batchId: string, @Req() req: Request) {
    return this.payments.approveBatch(user, batchId, client(req));
  }

  @Get()
  list(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(loanPaymentListQuerySchema)) query: LoanPaymentListQuery) {
    return this.payments.list(user, query);
  }

  @Get(':id')
  get(@CurrentUserDecorator() user: CurrentUser, @id() paymentId: string) {
    return this.payments.get(user, paymentId);
  }

  @Get(':id/proof')
  async proof(@CurrentUserDecorator() user: CurrentUser, @id() paymentId: string) {
    const { data, mime } = await this.payments.proof(user, paymentId);
    return new StreamableFile(data, { type: mime, disposition: 'inline', length: data.length });
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  approve(
    @CurrentUserDecorator() user: CurrentUser,
    @id() paymentId: string,
    @Body(new ZodValidationPipe(approveLoanPaymentSchema)) body: ApproveLoanPaymentInput,
    @Req() req: Request,
  ) {
    return this.payments.approve(user, paymentId, body, client(req));
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  reject(@CurrentUserDecorator() user: CurrentUser, @id() paymentId: string, @Body(new ZodValidationPipe(rejectLoanPaymentSchema)) body: RejectLoanPaymentInput, @Req() req: Request) {
    return this.payments.reject(user, paymentId, body.reason, client(req));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUserDecorator() user: CurrentUser, @id() paymentId: string, @Req() req: Request) {
    return this.payments.cancel(user, paymentId, client(req));
  }

  @Post(':id/reverse')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  reverse(@CurrentUserDecorator() user: CurrentUser, @id() paymentId: string, @Body(new ZodValidationPipe(reverseLoanPaymentSchema)) body: RejectLoanPaymentInput, @Req() req: Request) {
    return this.payments.reverse(user, paymentId, body.reason, client(req));
  }
}
