import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BalanceDto, ReconciliationCheckDto, ReconciliationDto } from '@society/shared';
import { todayIst } from '../common/dates';
import { Db } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

const ZERO = new Prisma.Decimal(0);

export interface Sums {
  type: string;
  referenceType: string | null;
  direction: 'IN' | 'OUT';
  amount: Prisma.Decimal;
  principal: Prisma.Decimal;
}

/** Totals of ledger entries grouped by type, reference and direction; the one place ledger sums are taken. */
export async function ledgerSums(db: Db, societyId: string, where: Prisma.FinancialTransactionWhereInput = {}): Promise<Sums[]> {
  const rows = await db.financialTransaction.groupBy({
    by: ['transactionType', 'referenceType', 'direction'],
    where: { societyId, ...where },
    _sum: { amount: true, principalAmount: true },
  });
  return rows.map((r) => ({
    type: r.transactionType,
    referenceType: r.referenceType,
    direction: r.direction,
    amount: r._sum.amount ?? ZERO,
    principal: r._sum.principalAmount ?? ZERO,
  }));
}

export const total = (rows: Sums[], pick: (r: Sums) => boolean, field: 'amount' | 'principal' = 'amount') =>
  rows.filter(pick).reduce((a, r) => a.plus(r[field]), ZERO);
/** IN minus OUT of the matching rows. */
export const net = (rows: Sums[], pick: (r: Sums) => boolean) =>
  total(rows, (r) => pick(r) && r.direction === 'IN').minus(total(rows, (r) => pick(r) && r.direction === 'OUT'));

/**
 * Loan principal still owed, derived only from the ledger: disbursements less reversed disbursements, less the principal of
 * EMI receipts plus the principal of reversed receipts. Used by snapshots and as an independent check on `loans`.
 */
export function principalOutstanding(rows: Sums[]): Prisma.Decimal {
  const disbursed = total(rows, (r) => r.type === 'LOAN_DISBURSEMENT').minus(total(rows, (r) => r.type === 'REVERSAL' && r.referenceType === 'loan'));
  const repaid = total(rows, (r) => r.type === 'EMI_RECEIPT', 'principal').minus(total(rows, (r) => r.type === 'REVERSAL' && r.referenceType === 'loan_payment', 'principal'));
  return disbursed.minus(repaid);
}

export interface PeriodSummary {
  opening: Prisma.Decimal;
  collections: Prisma.Decimal;
  penalties: Prisma.Decimal;
  emiPrincipal: Prisma.Decimal;
  emiInterest: Prisma.Decimal;
  otherIncome: Prisma.Decimal;
  loansDisbursed: Prisma.Decimal;
  expenses: Prisma.Decimal;
  otherPayments: Prisma.Decimal;
  openingBalanceEntries: Prisma.Decimal;
  adjustments: Prisma.Decimal;
  reversals: Prisma.Decimal;
  closing: Prisma.Decimal;
  /** Cash by the ledger at the end of the period (must equal `closing`). */
  ledgerCashAtEnd: Prisma.Decimal;
  principalOwedAtEnd: Prisma.Decimal;
}

/**
 * One period of the ledger by transaction date (D-082): opening + movements = closing. Shared by snapshots and the monthly
 * report so the two can never disagree.
 */
export async function periodSummary(db: Db, societyId: string, start: string, end: string): Promise<PeriodSummary> {
  const d = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
  const before = await ledgerSums(db, societyId, { transactionDate: { lt: d(start) } });
  const during = await ledgerSums(db, societyId, { transactionDate: { gte: d(start), lte: d(end) } });
  const upToEnd = await ledgerSums(db, societyId, { transactionDate: { lte: d(end) } });
  const opening = net(before, () => true);
  const t = (type: string) => total(during, (r) => r.type === type);
  const emiPrincipal = total(during, (r) => r.type === 'EMI_RECEIPT', 'principal');
  const emiInterest = t('EMI_RECEIPT').minus(emiPrincipal);
  const adjustments = net(during, (r) => r.type === 'ADJUSTMENT');
  const reversals = net(during, (r) => r.type === 'REVERSAL');
  const closing = opening
    .plus(t('COLLECTION')).plus(t('PENALTY')).plus(emiPrincipal).plus(emiInterest).plus(t('OTHER_INCOME'))
    .minus(t('LOAN_DISBURSEMENT')).minus(t('EXPENSE')).minus(t('OTHER_PAYMENT'))
    .plus(t('OPENING_BALANCE')).plus(adjustments).plus(reversals);
  return {
    opening,
    collections: t('COLLECTION'),
    penalties: t('PENALTY'),
    emiPrincipal,
    emiInterest,
    otherIncome: t('OTHER_INCOME'),
    loansDisbursed: t('LOAN_DISBURSEMENT'),
    expenses: t('EXPENSE'),
    otherPayments: t('OTHER_PAYMENT'),
    openingBalanceEntries: t('OPENING_BALANCE'),
    adjustments,
    reversals,
    closing,
    ledgerCashAtEnd: net(upToEnd, () => true),
    principalOwedAtEnd: principalOutstanding(upToEnd),
  };
}

/** Society balance and reconciliation (spec 03 §2, §8). Everything is computed from the ledger on demand (D-082). */
@Injectable()
export class BalanceService {
  constructor(private readonly prisma: PrismaService) {}

  /** Entries that still count: not reversed, and not the reversal rows themselves (those cancel the reversed originals). */
  private live = { status: 'POSTED' as const, transactionType: { not: 'REVERSAL' as const } };

  async balance(societyId: string): Promise<BalanceDto> {
    const all = await ledgerSums(this.prisma, societyId);
    const live = await ledgerSums(this.prisma, societyId, this.live);
    const cash = net(all, () => true);
    const t = (type: string) => total(live, (r) => r.type === type);
    const running = await this.prisma.loan.aggregate({ where: { societyId, status: 'DISBURSED' }, _sum: { outstandingPrincipal: true }, _count: true });
    return {
      cashBalance: cash.toFixed(2),
      availableForLoans: cash.toFixed(2),
      loanPrincipalOutstanding: (running._sum.outstandingPrincipal ?? ZERO).toFixed(2),
      runningLoans: running._count,
      totals: {
        openingBalance: t('OPENING_BALANCE').toFixed(2),
        collections: t('COLLECTION').toFixed(2),
        penalties: t('PENALTY').toFixed(2),
        emiPrincipal: total(live, (r) => r.type === 'EMI_RECEIPT', 'principal').toFixed(2),
        emiInterest: t('EMI_RECEIPT').minus(total(live, (r) => r.type === 'EMI_RECEIPT', 'principal')).toFixed(2),
        otherIncome: t('OTHER_INCOME').toFixed(2),
        loansDisbursed: t('LOAN_DISBURSEMENT').toFixed(2),
        expenses: t('EXPENSE').toFixed(2),
        otherPayments: t('OTHER_PAYMENT').toFixed(2),
        adjustmentsNet: net(live, (r) => r.type === 'ADJUSTMENT').toFixed(2),
      },
      asOf: todayIst(),
    };
  }

  async reconcile(societyId: string): Promise<ReconciliationDto> {
    const all = await ledgerSums(this.prisma, societyId);
    const live = await ledgerSums(this.prisma, societyId, this.live);
    const sumOf = async <T>(p: Promise<T>) => p;
    const [pay, loanPay, disbursed, running, expenses, dues, reversedRows, reversalRows] = await sumOf(
      Promise.all([
        this.prisma.payment.aggregate({ where: { societyId, status: 'CONFIRMED', paymentType: 'COLLECTION' }, _sum: { amount: true, penaltyAmount: true } }),
        this.prisma.loanPayment.aggregate({ where: { societyId, status: 'CONFIRMED' }, _sum: { principalAmount: true, interestAmount: true, penaltyAmount: true } }),
        this.prisma.loan.aggregate({ where: { societyId, disbursementLedgerTxId: { not: null } }, _sum: { principalAmount: true } }),
        this.prisma.loan.aggregate({ where: { societyId, status: 'DISBURSED' }, _sum: { outstandingPrincipal: true } }),
        this.prisma.expense.aggregate({ where: { societyId, status: 'POSTED' }, _sum: { amount: true } }),
        this.prisma.loanDue.aggregate({ where: { societyId, status: 'PAID' }, _sum: { principalPaid: true } }),
        this.prisma.financialTransaction.aggregate({ where: { societyId, status: 'REVERSED' }, _sum: { amount: true }, _count: true }),
        this.prisma.financialTransaction.aggregate({ where: { societyId, transactionType: 'REVERSAL' }, _sum: { amount: true }, _count: true }),
      ]),
    );
    const d = (v: Prisma.Decimal | null | undefined) => v ?? ZERO;
    const checks: ReconciliationCheckDto[] = [];
    const add = (code: string, label: string, expected: Prisma.Decimal, actual: Prisma.Decimal) =>
      checks.push({ code, label, expected: expected.toFixed(2), actual: actual.toFixed(2), difference: actual.minus(expected).toFixed(2), ok: actual.equals(expected) });

    add('cash_equals_live_entries', 'Cash balance equals the total of all live entries', net(live, () => true), net(all, () => true));
    add('collections', 'Confirmed collection payments equal collection entries', d(pay._sum.amount), total(live, (r) => r.type === 'COLLECTION'));
    add('emi_receipts', 'Confirmed loan payments (principal + interest) equal EMI entries', d(loanPay._sum.principalAmount).plus(d(loanPay._sum.interestAmount)), total(live, (r) => r.type === 'EMI_RECEIPT'));
    add('penalties', 'Penalties charged on confirmed payments equal penalty entries', d(pay._sum.penaltyAmount).plus(d(loanPay._sum.penaltyAmount)), total(live, (r) => r.type === 'PENALTY'));
    add('disbursements', 'Principal of paid-out loans equals disbursement entries', d(disbursed._sum.principalAmount), total(live, (r) => r.type === 'LOAN_DISBURSEMENT'));
    add('outstanding_principal', 'Principal owed on running loans equals what the ledger says is still owed', principalOutstanding(all), d(running._sum.outstandingPrincipal));
    add('loan_dues_principal', 'Principal marked paid on monthly dues equals principal of confirmed loan payments', d(loanPay._sum.principalAmount), d(dues._sum.principalPaid));
    add('expenses', 'Posted expenses equal expense entries', d(expenses._sum.amount), total(live, (r) => r.type === 'EXPENSE'));
    add('reversals', 'Every reversed entry has exactly one reversal of the same amount', d(reversedRows._sum.amount).plus(reversedRows._count), d(reversalRows._sum.amount).plus(reversalRows._count));
    return { ok: checks.every((c) => c.ok), checkedAt: new Date().toISOString(), checks };
  }
}
