import { HttpStatus, Injectable } from '@nestjs/common';
import { LedgerDirection, LedgerType, Prisma } from '@prisma/client';
import { AppError } from '../common/errors';
import { Db } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

export interface PostEntryInput {
  societyId: string;
  type: LedgerType;
  direction: LedgerDirection;
  /** Decimal string, e.g. "500.00". Must be > 0. */
  amount: string;
  principalAmount?: string;
  interestAmount?: string;
  /** Business date, YYYY-MM-DD (society timezone). */
  transactionDate: string;
  referenceType?: string;
  referenceId?: string;
  description?: string;
  createdBy: string;
}

/** Which direction each ledger type must have (REVERSAL and ADJUSTMENT are free). */
const FIXED_DIRECTION: Partial<Record<LedgerType, LedgerDirection>> = {
  OPENING_BALANCE: 'IN',
  COLLECTION: 'IN',
  PENALTY: 'IN',
  EMI_RECEIPT: 'IN',
  OTHER_INCOME: 'IN',
  LOAN_DISBURSEMENT: 'OUT',
  EXPENSE: 'OUT',
  OTHER_PAYMENT: 'OUT',
};

/**
 * The ONLY writer of financial_transactions. Ledger rows are never updated or deleted
 * (database triggers enforce it); corrections are posted with `reverse()` or ADJUSTMENT entries.
 * Callers must pass their transaction client so the ledger row commits with the business change.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async post(input: PostEntryInput, tx?: Db) {
    const db = tx ?? this.prisma;
    const amount = new Prisma.Decimal(input.amount);
    if (!amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 2) {
      throw new AppError('invalid_amount', 'Amount must be greater than zero with at most 2 decimals');
    }
    const expected = FIXED_DIRECTION[input.type];
    if (expected && expected !== input.direction) {
      throw new AppError('invalid_direction', `${input.type} must be ${expected}`);
    }
    if (input.principalAmount !== undefined || input.interestAmount !== undefined) {
      const p = new Prisma.Decimal(input.principalAmount ?? 0);
      const i = new Prisma.Decimal(input.interestAmount ?? 0);
      if (!p.plus(i).equals(amount)) {
        throw new AppError('invalid_split', 'principal + interest must equal amount');
      }
    }

    return db.financialTransaction.create({
      data: {
        societyId: input.societyId,
        transactionType: input.type,
        direction: input.direction,
        amount,
        principalAmount: input.principalAmount ? new Prisma.Decimal(input.principalAmount) : null,
        interestAmount: input.interestAmount ? new Prisma.Decimal(input.interestAmount) : null,
        transactionDate: new Date(`${input.transactionDate}T00:00:00.000Z`),
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        description: input.description ?? null,
        createdBy: input.createdBy,
      },
    });
  }

  /**
   * Reverse a posted entry: inserts an opposite-direction REVERSAL row and flips the original to REVERSED
   * (the single update the database trigger permits). A transaction can be reversed only once.
   */
  async reverse(
    params: { societyId: string; transactionId: string; reason: string; createdBy: string; date: string },
    tx: Prisma.TransactionClient,
  ) {
    const original = await tx.financialTransaction.findFirst({
      where: { id: params.transactionId, societyId: params.societyId },
    });
    if (!original) throw new AppError('not_found', 'Transaction not found', HttpStatus.NOT_FOUND);
    if (original.status === 'REVERSED' || original.transactionType === 'REVERSAL') {
      throw new AppError('already_reversed', 'This transaction cannot be reversed', HttpStatus.CONFLICT);
    }

    const reversal = await tx.financialTransaction.create({
      data: {
        societyId: original.societyId,
        transactionType: 'REVERSAL',
        direction: original.direction === 'IN' ? 'OUT' : 'IN',
        amount: original.amount,
        principalAmount: original.principalAmount,
        interestAmount: original.interestAmount,
        transactionDate: new Date(`${params.date}T00:00:00.000Z`),
        referenceType: original.referenceType,
        referenceId: original.referenceId,
        description: `Reversal: ${params.reason}`,
        createdBy: params.createdBy,
        reversalOfTransactionId: original.id,
      },
    });
    await tx.financialTransaction.update({ where: { id: original.id }, data: { status: 'REVERSED' } });
    return reversal;
  }

  /**
   * Serializes everything that checks the cash balance and then spends it (loan disbursement now, expenses in Phase 6):
   * a society-wide transaction-scoped advisory lock, released at commit/rollback. Money coming IN needs no lock.
   */
  async lockCash(tx: Prisma.TransactionClient, societyId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash:${societyId}`}))`;
  }

  /** Cash balance = sum(IN) - sum(OUT) over all entries (reversals are entries too, so no special casing). */
  async cashBalance(societyId: string, tx?: Db): Promise<Prisma.Decimal> {
    const db = tx ?? this.prisma;
    const rows = await db.financialTransaction.groupBy({
      by: ['direction'],
      where: { societyId },
      _sum: { amount: true },
    });
    const sum = (d: LedgerDirection) =>
      rows.find((r) => r.direction === d)?._sum.amount ?? new Prisma.Decimal(0);
    return sum('IN').minus(sum('OUT'));
  }
}
