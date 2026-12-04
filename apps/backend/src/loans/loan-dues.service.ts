import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser, LoanDueDto, LoanDueListQuery, Paginated } from '@society/shared';
import { addMonths, currentMonthIst, dayOfMonth, daysBetween, toDate, toYmd, todayIst } from '../common/dates';
import { claimVisibility } from '../common/claims';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { monthlyInterest } from './loan-math';
import { LoanSettingsService } from './loan-settings.service';

type Db = Prisma.TransactionClient | PrismaService;

/** Waiting claims show only to the Admin, the submitter and the member (D-090). */
const dueIncludeFor = (user: CurrentUser) =>
  ({
    loan: {
      include: {
        beneficiary: { select: { id: true, name: true, memberCode: true } },
        master: { select: { id: true, name: true, memberCode: true } },
      },
    },
    payments: {
      where: { AND: [{ status: { in: ['PENDING_APPROVAL', 'CONFIRMED'] as ('PENDING_APPROVAL' | 'CONFIRMED')[] } }, claimVisibility(user, 'loan')] },
      select: { id: true, status: true },
    },
  }) satisfies Prisma.LoanDueInclude;

type DueRow = Prisma.LoanDueGetPayload<{ include: ReturnType<typeof dueIncludeFor> }>;

/** Late penalty for a due (D-067): per account per day, for every day after the due date up to the payment date. */
export function loanPenalty(dueDate: Date, paymentYmd: string, perAccountPerDay: Prisma.Decimal, accounts: number) {
  const days = Math.max(0, daysBetween(toYmd(dueDate), paymentYmd));
  return { days, amount: perAccountPerDay.mul(accounts).mul(days) };
}

/**
 * Monthly dues of disbursed loans (D-069). One row per loan per month, created lazily up to the current month. A due is
 * that month's interest (on the principal owed at the previous due date, D-078) plus the minimum principal (the EMI). Unpaid dues are recalculated
 * whenever the principal or the loan terms change, so they always match the loan.
 */
@Injectable()
export class LoanDuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LoanSettingsService,
  ) {}

  /** Creates the missing dues of one loan up to the current month. Safe to call repeatedly and concurrently. */
  async ensure(loanId: string, db: Db = this.prisma, throughMonth?: string): Promise<void> {
    const loan = await db.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.status !== 'DISBURSED' || !loan.firstDueDate || loan.outstandingPrincipal.lte(0)) return;
    const dueDay = await this.settings.dueDay(loan.societyId, db);
    const first = `${toYmd(loan.firstDueDate).slice(0, 7)}-01`;
    const last = throughMonth && throughMonth > currentMonthIst() ? throughMonth : currentMonthIst();
    if (first > last) return;
    const have = await db.loanDue.findMany({ where: { loanId }, select: { id: true, dueMonth: true, status: true, cancelledByPayment: true } });
    const existing = new Map(have.map((d) => [toYmd(d.dueMonth), d]));
    const rows: Prisma.LoanDueCreateManyInput[] = [];
    for (let m = first; m <= last; m = addMonths(m, 1)) {
      const dueDate = m === first ? toYmd(loan.firstDueDate) : dayOfMonth(m, dueDay);
      const old = existing.get(m);
      if (!old) rows.push(await this.build(db, loan, m, dueDate, dueDay, first));
      else if (old.status === 'CANCELLED' && !old.cancelledByPayment) {
        // Set aside when a disbursement was reversed; the loan is running again, so the month is payable again.
        const b = await this.build(db, loan, m, dueDate, dueDay, first);
        await db.loanDue.update({
          where: { id: old.id },
          data: { status: 'PENDING', dueDate: b.dueDate, openingPrincipal: b.openingPrincipal, interestDue: b.interestDue, principalDue: b.principalDue, accountCount: b.accountCount },
        });
      }
    }
    if (rows.length) await db.loanDue.createMany({ data: rows, skipDuplicates: true });
  }

  /**
   * Principal still owed on a date: the loan amount less the principal of confirmed payments made on or before it (D-078).
   * Interest of a month is charged on the principal owed at the previous due date, so principal repaid after that date
   * only lowers the interest from the following month on.
   */
  async principalOn(db: Db, loanId: string, principalAmount: Prisma.Decimal, ymd: string): Promise<Prisma.Decimal> {
    const paid = await db.loanPayment.aggregate({
      where: { loanId, status: 'CONFIRMED', paymentDate: { lte: toDate(ymd) } },
      _sum: { principalAmount: true },
    });
    return principalAmount.minus(paid._sum.principalAmount ?? 0);
  }

  async build(db: Db, loan: Prisma.LoanGetPayload<object>, month: string, dueDate: string, dueDay: number, firstMonth: string): Promise<Prisma.LoanDueCreateManyInput> {
    const outstanding = loan.outstandingPrincipal;
    const previousDueDate = dayOfMonth(addMonths(month, -1), month === firstMonth ? Math.min(dueDay, 28) : dueDay);
    const base = await this.principalOn(db, loan.id, loan.principalAmount, previousDueDate);
    const interestBase = Prisma.Decimal.min(base, loan.principalAmount);
    return {
      societyId: loan.societyId,
      loanId: loan.id,
      dueMonth: toDate(month),
      dueDate: toDate(dueDate),
      openingPrincipal: interestBase,
      interestDue: monthlyInterest(interestBase, loan.interestRateMonthly),
      principalDue: Prisma.Decimal.min(loan.emiAmount, outstanding),
      accountCount: loan.accountCount,
    };
  }

  /** Drops a loan's unpaid dues: rows with no payment history are deleted, the others are set aside (CANCELLED) and can come back. */
  async clear(tx: Prisma.TransactionClient, loanId: string): Promise<void> {
    await tx.loanDue.deleteMany({ where: { loanId, status: 'PENDING', payments: { none: {} } } });
    await tx.loanDue.updateMany({ where: { loanId, status: 'PENDING' }, data: { status: 'CANCELLED', cancelledByPayment: null } });
  }

  /** Brings every unpaid due without an open claim in line with the loan's current principal, rate, EMI and accounts. */
  async recalcPending(tx: Prisma.TransactionClient, loanId: string): Promise<void> {
    const loan = await tx.loan.findUniqueOrThrow({ where: { id: loanId } });
    if (loan.outstandingPrincipal.lte(0)) return;
    const pending = await tx.loanDue.findMany({
      where: { loanId, status: 'PENDING', payments: { none: { status: { in: ['PENDING_APPROVAL', 'CONFIRMED'] } } } },
    });
    const dueDay = await this.settings.dueDay(loan.societyId, tx);
    const firstMonth = loan.firstDueDate ? `${toYmd(loan.firstDueDate).slice(0, 7)}-01` : '';
    for (const d of pending) {
      const fresh = await this.build(tx, loan, toYmd(d.dueMonth), toYmd(d.dueDate), dueDay, firstMonth);
      await tx.loanDue.update({
        where: { id: d.id },
        data: { openingPrincipal: fresh.openingPrincipal, interestDue: fresh.interestDue, principalDue: fresh.principalDue, accountCount: fresh.accountCount },
      });
    }
  }

  async toDtos(rows: DueRow[], societyId: string): Promise<LoanDueDto[]> {
    const perDay = await this.settings.penaltyPerAccountPerDay(societyId);
    const today = todayIst();
    return rows.map((d) => {
      const unpaid = d.status === 'PENDING';
      const late = Math.max(0, daysBetween(toYmd(d.dueDate), today));
      const open = d.payments[0] ?? null;
      return {
        id: d.id,
        loanId: d.loanId,
        loanNumber: d.loan.loanNumber,
        beneficiary: d.loan.beneficiary,
        responsibleMaster: d.loan.master,
        dueMonth: toYmd(d.dueMonth),
        dueDate: toYmd(d.dueDate),
        accountCount: d.accountCount,
        openingPrincipal: d.openingPrincipal.toFixed(2),
        interestDue: d.interestDue.toFixed(2),
        principalDue: d.principalDue.toFixed(2),
        minimumTotal: d.interestDue.plus(d.principalDue).toFixed(2),
        status: d.status,
        overdue: unpaid && late > 0,
        daysLate: unpaid ? late : 0,
        penaltyDue: unpaid && !open ? perDay.mul(d.accountCount).mul(late).toFixed(2) : '0.00',
        principalPaid: d.principalPaid.toFixed(2),
        interestPaid: d.interestPaid.toFixed(2),
        penaltyPaid: d.penaltyPaid.toFixed(2),
        paidAt: d.paidAt ? d.paidAt.toISOString() : null,
        payment: open ? { id: open.id, status: open.status } : null,
      };
    });
  }

  /** Dues the caller may see, newest month first. Admin: all; Master: their loans (responsible, own, their members'); member: own. */
  async list(user: CurrentUser, scope: Prisma.LoanWhereInput, query: LoanDueListQuery): Promise<Paginated<LoanDueDto>> {
    const visible = await this.prisma.loan.findMany({
      where: { AND: [scope, { status: 'DISBURSED' }, query.loanId ? { id: query.loanId } : {}] },
      select: { id: true },
    });
    for (const l of visible) await this.ensure(l.id);
    const today = toDate(todayIst());
    const where: Prisma.LoanDueWhereInput = {
      societyId: user.societyId,
      loanId: { in: visible.map((l) => l.id) },
      status: query.status,
      ...(query.overdue === 'true' ? { status: 'PENDING', dueDate: { lt: today } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.loanDue.count({ where }),
      this.prisma.loanDue.findMany({
        where,
        include: dueIncludeFor(user),
        orderBy: [{ dueMonth: 'desc' }, { loan: { loanNumber: 'asc' } }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { data: await this.toDtos(rows, user.societyId), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  /** All dues of one loan (oldest first) for the loan screen; the caller's scope has already been checked. */
  async forLoan(user: CurrentUser, loanId: string): Promise<LoanDueDto[]> {
    const societyId = user.societyId;
    await this.ensure(loanId);
    const rows = await this.prisma.loanDue.findMany({ where: { loanId, societyId }, include: dueIncludeFor(user), orderBy: { dueMonth: 'asc' } });
    return this.toDtos(rows, societyId);
  }

  static notFound() {
    return new AppError('not_found', 'Due not found', HttpStatus.NOT_FOUND);
  }
}
