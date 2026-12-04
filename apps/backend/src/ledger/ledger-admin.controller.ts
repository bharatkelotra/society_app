import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  AdjustmentInput,
  adjustmentSchema,
  CreateExpenseCategoryInput,
  createExpenseCategorySchema,
  CreateExpenseInput,
  createExpenseSchema,
  CurrentUser,
  ExpenseListQuery,
  expenseListQuerySchema,
  GenerateSnapshotInput,
  generateSnapshotSchema,
  LedgerListQuery,
  ledgerListQuerySchema,
  OtherEntryInput,
  otherEntrySchema,
  ReverseEntryInput,
  reverseEntrySchema,
  UpdateExpenseCategoryInput,
  updateExpenseCategorySchema,
} from '@society/shared';
import { CurrentUserDecorator, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Idempotent } from '../idempotency/idempotency.interceptor';
import { BalanceService } from './balance.service';
import { ExpensesService } from './expenses.service';
import { LedgerEntriesService } from './ledger-entries.service';
import { SnapshotsService } from './snapshots.service';

const client = (req: Request) => ({ ip: req.ip });
const id = () => Param('id', ParseUUIDPipe);

/** Phase 6: society balance, expenses, manual ledger entries, transaction history, reconciliation, snapshots. Every member may read; only the Admin changes (D-089). */
@ApiTags('ledger')
@ApiBearerAuth()
@Controller()
export class LedgerAdminController {
  constructor(
    private readonly balance: BalanceService,
    private readonly expenses: ExpensesService,
    private readonly entries: LedgerEntriesService,
    private readonly snapshots: SnapshotsService,
  ) {}

  @Get('society/balance')
  getBalance(@CurrentUserDecorator() user: CurrentUser) {
    return this.balance.balance(user.societyId);
  }

  @Get('society/reconciliation')
  reconcile(@CurrentUserDecorator() user: CurrentUser) {
    return this.balance.reconcile(user.societyId);
  }

  // ---- history and manual entries
  @Get('ledger')
  list(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(ledgerListQuerySchema)) query: LedgerListQuery) {
    return this.entries.list(user.societyId, query);
  }

  @Post('ledger/other-income')
  @Roles('ADMIN')
  @Idempotent()
  otherIncome(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(otherEntrySchema)) body: OtherEntryInput, @Req() req: Request) {
    return this.entries.otherIncome(user, body, client(req));
  }

  @Post('ledger/other-payment')
  @Roles('ADMIN')
  @Idempotent()
  otherPayment(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(otherEntrySchema)) body: OtherEntryInput, @Req() req: Request) {
    return this.entries.otherPayment(user, body, client(req));
  }

  @Post('ledger/adjustments')
  @Roles('ADMIN')
  @Idempotent()
  adjustment(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(adjustmentSchema)) body: AdjustmentInput, @Req() req: Request) {
    return this.entries.adjustment(user, body, client(req));
  }

  @Post('ledger/:id/reverse')
  @Roles('ADMIN')
  @HttpCode(200)
  @Idempotent()
  reverseEntry(@CurrentUserDecorator() user: CurrentUser, @id() entryId: string, @Body(new ZodValidationPipe(reverseEntrySchema)) body: ReverseEntryInput, @Req() req: Request) {
    return this.entries.reverse(user, entryId, body.reason, client(req));
  }

  // ---- expense categories and expenses
  @Get('expense-categories')
  categories(@CurrentUserDecorator() user: CurrentUser) {
    return this.expenses.categories(user.societyId);
  }

  @Post('expense-categories')
  @Roles('ADMIN')
  createCategory(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(createExpenseCategorySchema)) body: CreateExpenseCategoryInput, @Req() req: Request) {
    return this.expenses.createCategory(user, body, client(req));
  }

  @Patch('expense-categories/:id')
  @Roles('ADMIN')
  updateCategory(@CurrentUserDecorator() user: CurrentUser, @id() categoryId: string, @Body(new ZodValidationPipe(updateExpenseCategorySchema)) body: UpdateExpenseCategoryInput, @Req() req: Request) {
    return this.expenses.updateCategory(user, categoryId, body, client(req));
  }

  @Get('expenses')
  listExpenses(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(expenseListQuerySchema)) query: ExpenseListQuery) {
    return this.expenses.list(user.societyId, query);
  }

  @Post('expenses')
  @Roles('ADMIN')
  @Idempotent()
  createExpense(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(createExpenseSchema)) body: CreateExpenseInput, @Req() req: Request) {
    return this.expenses.create(user, body, client(req));
  }

  @Get('expenses/:id')
  getExpense(@CurrentUserDecorator() user: CurrentUser, @id() expenseId: string) {
    return this.expenses.get(user.societyId, expenseId);
  }

  @Get('expenses/:id/proof')
  async expenseProof(@CurrentUserDecorator() user: CurrentUser, @id() expenseId: string) {
    const { data, mime } = await this.expenses.proof(user.societyId, expenseId);
    return new StreamableFile(data, { type: mime, disposition: 'inline', length: data.length });
  }

  @Post('expenses/:id/reverse')
  @Roles('ADMIN')
  @HttpCode(200)
  @Idempotent()
  reverseExpense(@CurrentUserDecorator() user: CurrentUser, @id() expenseId: string, @Body(new ZodValidationPipe(reverseEntrySchema)) body: ReverseEntryInput, @Req() req: Request) {
    return this.expenses.reverse(user, expenseId, body.reason, client(req));
  }

  // ---- snapshots
  @Get('snapshots')
  listSnapshots(@CurrentUserDecorator() user: CurrentUser) {
    return this.snapshots.list(user.societyId);
  }

  @Post('snapshots/generate')
  @Roles('ADMIN')
  @HttpCode(201)
  @Idempotent()
  generateSnapshot(@CurrentUserDecorator() user: CurrentUser, @Body(new ZodValidationPipe(generateSnapshotSchema)) body: GenerateSnapshotInput, @Req() req: Request) {
    return this.snapshots.generate(user, body.month, client(req));
  }

  @Get('snapshots/:id')
  getSnapshot(@CurrentUserDecorator() user: CurrentUser, @id() snapshotId: string) {
    return this.snapshots.get(user.societyId, snapshotId);
  }
}
