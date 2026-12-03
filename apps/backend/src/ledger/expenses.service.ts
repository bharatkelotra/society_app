import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CreateExpenseCategoryInput,
  CreateExpenseInput,
  CurrentUser,
  ExpenseCategoryDto,
  ExpenseDto,
  ExpenseListQuery,
  Paginated,
  UpdateExpenseCategoryInput,
} from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { toDate, toYmd, todayIst } from '../common/dates';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { LedgerService } from './ledger.service';

type Client = { ip?: string | null };
const include = { category: { select: { id: true, name: true } } } satisfies Prisma.ExpenseInclude;
type Row = Prisma.ExpenseGetPayload<{ include: typeof include }>;

const toDto = (e: Row): ExpenseDto => ({
  id: e.id,
  category: e.category,
  amount: e.amount.toFixed(2),
  expenseDate: toYmd(e.expenseDate),
  payee: e.payee,
  description: e.description,
  hasProof: !!e.proofKey,
  status: e.status,
  reversalReason: e.reversalReason,
  createdAt: e.createdAt.toISOString(),
});

/**
 * Expense categories (D-084) and expenses (D-083). An expense posts EXPENSE OUT at once, under the society-wide cash lock,
 * and is refused when the cash would go negative. Corrections are reversals; nothing is ever deleted.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly uploads: UploadsService,
  ) {}

  // ---------------------------------------------------------------- categories

  async categories(societyId: string): Promise<ExpenseCategoryDto[]> {
    const rows = await this.prisma.expenseCategory.findMany({ where: { societyId }, orderBy: { name: 'asc' } });
    return rows.map((c) => ({ id: c.id, name: c.name, active: c.active }));
  }

  private async assertNameFree(societyId: string, name: string, exceptId?: string) {
    const clash = await this.prisma.expenseCategory.findFirst({
      where: { societyId, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (clash) throw new AppError('category_exists', 'A category with this name already exists', HttpStatus.CONFLICT);
  }

  async createCategory(actor: CurrentUser, input: CreateExpenseCategoryInput, client: Client): Promise<ExpenseCategoryDto> {
    await this.assertNameFree(actor.societyId, input.name);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await tx.expenseCategory.create({ data: { societyId: actor.societyId, name: input.name } });
        await this.audit.record({ societyId: actor.societyId, actorUserId: actor.id, action: 'expense_category.create', recordType: 'expense_category', recordId: c.id, after: { name: c.name }, ip: client.ip }, tx);
        return { id: c.id, name: c.name, active: c.active };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('category_exists', 'A category with this name already exists', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  async updateCategory(actor: CurrentUser, id: string, input: UpdateExpenseCategoryInput, client: Client): Promise<ExpenseCategoryDto> {
    const old = await this.prisma.expenseCategory.findFirst({ where: { id, societyId: actor.societyId } });
    if (!old) throw new AppError('not_found', 'Category not found', HttpStatus.NOT_FOUND);
    if (input.name) await this.assertNameFree(actor.societyId, input.name, id);
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.expenseCategory.update({ where: { id }, data: { name: input.name, active: input.active } });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'expense_category.update', recordType: 'expense_category', recordId: id, before: { name: old.name, active: old.active }, after: { name: c.name, active: c.active }, ip: client.ip },
        tx,
      );
      return { id: c.id, name: c.name, active: c.active };
    });
  }

  // ---------------------------------------------------------------- expenses

  async list(societyId: string, query: ExpenseListQuery): Promise<Paginated<ExpenseDto>> {
    const where: Prisma.ExpenseWhereInput = {
      societyId,
      categoryId: query.categoryId,
      status: query.status,
      ...(query.from || query.to ? { expenseDate: { gte: query.from ? toDate(query.from) : undefined, lte: query.to ? toDate(query.to) : undefined } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.expense.count({ where }),
      this.prisma.expense.findMany({ where, include, orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    return { data: rows.map(toDto), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  private async find(societyId: string, id: string): Promise<Row> {
    const e = await this.prisma.expense.findFirst({ where: { id, societyId }, include });
    if (!e) throw new AppError('not_found', 'Expense not found', HttpStatus.NOT_FOUND);
    return e;
  }

  async get(societyId: string, id: string): Promise<ExpenseDto> {
    return toDto(await this.find(societyId, id));
  }

  async proof(societyId: string, id: string): Promise<{ data: Buffer; mime: string }> {
    const e = await this.find(societyId, id);
    const full = await this.prisma.expense.findUniqueOrThrow({ where: { id: e.id }, select: { proofKey: true } });
    if (!full.proofKey) throw new AppError('not_found', 'No bill was attached', HttpStatus.NOT_FOUND);
    return this.uploads.readProof(full.proofKey);
  }

  async create(actor: CurrentUser, input: CreateExpenseInput, client: Client): Promise<ExpenseDto> {
    if (input.expenseDate > todayIst()) throw new AppError('future_date', 'The expense date cannot be in the future');
    const category = await this.prisma.expenseCategory.findFirst({ where: { id: input.categoryId, societyId: actor.societyId } });
    if (!category) throw new AppError('not_found', 'Category not found', HttpStatus.NOT_FOUND);
    if (!category.active) throw new AppError('category_inactive', 'This category is no longer in use');
    if (input.proofKey) await this.uploads.assertOwnedProof(actor.societyId, actor.id, input.proofKey);
    const amount = new Prisma.Decimal(input.amount);

    return this.prisma.$transaction(async (tx) => {
      await this.ledger.lockCash(tx, actor.societyId);
      const cash = await this.ledger.cashBalance(actor.societyId, tx);
      if (cash.lt(amount)) {
        throw new AppError('insufficient_cash', `Not enough cash. Available ₹${cash.toFixed(2)}, expense ₹${amount.toFixed(2)}.`, HttpStatus.UNPROCESSABLE_ENTITY);
      }
      const entry = await this.ledger.post(
        {
          societyId: actor.societyId,
          type: 'EXPENSE',
          direction: 'OUT',
          amount: amount.toFixed(2),
          transactionDate: input.expenseDate,
          referenceType: 'expense',
          description: `${category.name}: ${input.description}`,
          createdBy: actor.id,
        },
        tx,
      );
      const created = await tx.expense.create({
        data: {
          societyId: actor.societyId,
          categoryId: category.id,
          amount,
          expenseDate: toDate(input.expenseDate),
          payee: input.payee || null,
          description: input.description,
          proofKey: input.proofKey ?? null,
          ledgerTransactionId: entry.id,
          createdBy: actor.id,
        },
        include,
      });
      await this.audit.record({ societyId: actor.societyId, actorUserId: actor.id, action: 'expense.create', recordType: 'expense', recordId: created.id, after: toDto(created), ip: client.ip }, tx);
      return toDto(created);
    });
  }

  async reverse(actor: CurrentUser, id: string, reason: string, client: Client): Promise<ExpenseDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.find(actor.societyId, id);
      await tx.$queryRaw`SELECT id FROM expenses WHERE id = ${id}::uuid FOR UPDATE`;
      const e = await tx.expense.findUniqueOrThrow({ where: { id }, include });
      if (e.status !== 'POSTED') throw new AppError('already_reversed', 'This expense was already reversed', HttpStatus.CONFLICT);
      await this.ledger.reverse({ societyId: actor.societyId, transactionId: e.ledgerTransactionId, reason, createdBy: actor.id, date: todayIst() }, tx);
      const updated = await tx.expense.update({ where: { id }, data: { status: 'REVERSED', reversalReason: reason, reversedBy: actor.id }, include });
      await this.audit.record({ societyId: actor.societyId, actorUserId: actor.id, action: 'expense.reverse', recordType: 'expense', recordId: id, before: { status: 'POSTED' }, after: { status: 'REVERSED', reason }, ip: client.ip }, tx);
      return toDto(updated);
    });
  }
}
