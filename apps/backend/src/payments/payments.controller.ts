import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  ApprovePaymentInput,
  approvePaymentSchema,
  CurrentUser,
  PaymentListQuery,
  paymentListQuerySchema,
  QuotePaymentInput,
  quotePaymentSchema,
  RejectPaymentInput,
  rejectPaymentSchema,
  ReversePaymentInput,
  reversePaymentSchema,
  SubmitBatchPaymentInput,
  submitBatchPaymentSchema,
  SubmitPaymentInput,
  submitPaymentSchema,
} from '@society/shared';
import { CurrentUserDecorator, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Idempotent } from '../idempotency/idempotency.interceptor';
import { PaymentsService } from './payments.service';

const client = (req: Request) => ({ ip: req.ip });

@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** A member submits a claim for their own due month; an Admin records a payment on behalf of any member (confirmed at once). */
  @Post()
  @Idempotent()
  submit(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(submitPaymentSchema)) body: SubmitPaymentInput,
    @Req() req: Request,
  ) {
    return this.payments.submit(user, body, client(req));
  }

  /** Preview the cost of paying these dues on a date: contribution + late penalty. No side effects. */
  @Post('quote')
  @HttpCode(200)
  quote(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(quotePaymentSchema)) body: QuotePaymentInput) {
    return this.payments.quote(user, body);
  }

  /**
   * One claim for many dues (a master paying for their members, or an Admin recording a lump sum). One payment per due is
   * created; a Master's wait for Admin approval. Only the Admin can approve (D-053).
   */
  @Post('batch')
  @Idempotent()
  @Roles('ADMIN', 'MASTER_MEMBER')
  submitBatch(
    @CurrentUserDecorator() user: CurrentUser,
    @Body(new ZodValidationPipe(submitBatchPaymentSchema)) body: SubmitBatchPaymentInput,
    @Req() req: Request,
  ) {
    return this.payments.submitBatch(user, body, client(req));
  }

  /** Approve all still-waiting payments of one batch in one go. Admin only; all-or-nothing. */
  @Post('batch/:batchId/approve')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  approveBatch(@CurrentUserDecorator() user: CurrentUser, @Param('batchId', ParseUUIDPipe) batchId: string, @Req() req: Request) {
    return this.payments.approveBatch(user, batchId, client(req));
  }

  @Get()
  list(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(paymentListQuerySchema)) query: PaymentListQuery) {
    return this.payments.list(user, query);
  }

  @Get(':id')
  get(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(user, id);
  }

  /** The payment screenshot. Only people who may see the payment can fetch it. Never cached. */
  @Get(':id/proof')
  async proof(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const { data, mime } = await this.payments.proof(user, id);
    return new StreamableFile(data, { type: mime, disposition: 'inline', length: data.length });
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  approve(
    @CurrentUserDecorator() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(approvePaymentSchema)) body: ApprovePaymentInput,
    @Req() req: Request,
  ) {
    return this.payments.approve(user, id, body, client(req));
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  reject(
    @CurrentUserDecorator() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rejectPaymentSchema)) body: RejectPaymentInput,
    @Req() req: Request,
  ) {
    return this.payments.reject(user, id, body.reason, client(req));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.payments.cancel(user, id, client(req));
  }

  @Post(':id/reverse')
  @HttpCode(200)
  @Idempotent()
  @Roles('ADMIN')
  reverse(
    @CurrentUserDecorator() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reversePaymentSchema)) body: ReversePaymentInput,
    @Req() req: Request,
  ) {
    return this.payments.reverse(user, id, body.reason, client(req));
  }
}
