import { HttpStatus, Injectable } from '@nestjs/common';
import { LedgerDirection, LedgerType, Prisma } from '@prisma/client';
import type { AdjustmentInput, CurrentUser, LedgerEntryDto, LedgerListQuery, OtherEntryInput, Paginated } from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { toDate, toYmd, todayIst } from '../common/dates';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { LedgerService } from './ledger.service';

type Client = { ip?: string | null };
const MANUAL: LedgerType[] = ['OTHER_INCOME', 'OTHER_PAYMENT', 'ADJUSTMENT'];

const toDto = (t: Prisma.FinancialTransactionGetPayload<object>): LedgerEntryDto => ({
  id: t.id,
  type: t.transactionType,
  direction: t.direction,
  amount: t.amount.toFixed(2),
  principalAmount: t.principalAmount ? t.principalAmount.toFixed(2) : null,
  interestAmount: t.interestAmount ? t.interestAmount.toFixed(2) : null,
  transactionDate: toYmd(t.transactionDate),
  description: t.description,
  status: t.status,
  referenceType: t.referenceType,
  referenceId: t.referenceId,
  reversalOfId: t.reversalOfTransactionId,
  createdAt: t.createdAt.toISOString(),
});

/**
 * The Admin's transaction history and the manual entries (D-085): other income, other payments and adjustments, each with a
 * mandatory description. Anything that takes cash out needs enough cash under the society-wide lock.
 */
@Injectable()
export class LedgerEntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async list(societyId: string, query: LedgerListQuery): Promise<Paginated<LedgerEntryDto>> {
    const where: Prisma.FinancialTransactionWhereInput = {
      societyId,
      transactionType: query.type,
      direction: query.direction,
      status: query.status,
      ...(query.from || query.to ? { transactionDate: { gte: query.from ? toDate(query.from) : undefined, lte: query.to ? toDate(query.to) : undefined } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.financialTransaction.count({ where }),
      this.prisma.financialTransaction.findMany({ where, orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    return { data: rows.map(toDto), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  private async assertCash(tx: Prisma.TransactionClient, societyId: string, needed: Prisma.Decimal) {
    await this.ledger.lockCash(tx, societyId);
    const cash = await this.ledger.cashBalance(societyId, tx);
    if (cash.lt(needed)) {
      throw new AppError('insufficient_cash', `Not enough cash. Available ₹${cash.toFixed(2)}, needed ₹${needed.toFixed(2)}.`, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  private async add(actor: CurrentUser, type: LedgerType, direction: LedgerDirection, input: OtherEntryInput, client: Client): Promise<LedgerEntryDto> {
    if (input.date > todayIst()) throw new AppError('future_date', 'The date cannot be in the future');
    return this.prisma.$transaction(async (tx) => {
      if (direction === 'OUT') await this.assertCash(tx, actor.societyId, new Prisma.Decimal(input.amount));
      const entry = await this.ledger.post(
        { societyId: actor.societyId, type, direction, amount: new Prisma.Decimal(input.amount).toFixed(2), transactionDate: input.date, referenceType: 'manual', description: input.description, createdBy: actor.id },
        tx,
      );
      await this.audit.record({ societyId: actor.societyId, actorUserId: actor.id, action: `ledger.${type.toLowerCase()}`, recordType: 'ledger', recordId: entry.id, after: toDto(entry), ip: client.ip }, tx);
      return toDto(entry);
    });
  }

  otherIncome(actor: CurrentUser, input: OtherEntryInput, client: Client) {
    return this.add(actor, 'OTHER_INCOME', 'IN', input, client);
  }
  otherPayment(actor: CurrentUser, input: OtherEntryInput, client: Client) {
    return this.add(actor, 'OTHER_PAYMENT', 'OUT', input, client);
  }
  adjustment(actor: CurrentUser, input: AdjustmentInput, client: Client) {
    return this.add(actor, 'ADJUSTMENT', input.direction, input, client);
  }

  /** Reverse a manual entry. Entries that belong to another record are reversed from that record's own screen. */
  async reverse(actor: CurrentUser, id: string, reason: string, client: Client): Promise<LedgerEntryDto> {
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.financialTransaction.findFirst({ where: { id, societyId: actor.societyId } });
      if (!found) throw new AppError('not_found', 'Entry not found', HttpStatus.NOT_FOUND);
      if (!MANUAL.includes(found.transactionType)) {
        throw new AppError('use_source_screen', 'This entry belongs to another record. Reverse it from there.', HttpStatus.UNPROCESSABLE_ENTITY);
      }
      // Taking back money that came in must not push the cash below zero.
      if (found.direction === 'IN') await this.assertCash(tx, actor.societyId, found.amount);
      const reversal = await this.ledger.reverse({ societyId: actor.societyId, transactionId: id, reason, createdBy: actor.id, date: todayIst() }, tx);
      await this.audit.record({ societyId: actor.societyId, actorUserId: actor.id, action: 'ledger.reverse', recordType: 'ledger', recordId: id, before: { status: 'POSTED' }, after: { status: 'REVERSED', reason, reversalId: reversal.id }, ip: client.ip }, tx);
      return toDto({ ...found, status: 'REVERSED' });
    });
  }
}
