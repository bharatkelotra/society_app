import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, ReceiptListQuery, receiptListQuerySchema } from '@society/shared';
import { CurrentUserDecorator } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ReceiptsService } from './receipts.service';

/** Receipts are readable by every member (D-089); they are created and voided only by payment confirmation and reversal. */
@ApiTags('receipts')
@ApiBearerAuth()
@Controller('receipts')
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Get()
  list(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(receiptListQuerySchema)) query: ReceiptListQuery) {
    return this.receipts.list(user.societyId, query);
  }

  @Get(':id')
  get(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.receipts.get(user.societyId, id);
  }
}
