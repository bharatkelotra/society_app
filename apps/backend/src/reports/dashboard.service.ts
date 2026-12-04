import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser, DashboardDto } from '@society/shared';
import { CollectionsService } from '../collections/collections.service';
import { addMonths, currentMonthIst, toDate, toYmd, todayIst } from '../common/dates';
import { BalanceService, periodSummary } from '../ledger/balance.service';
import { LoanDuesService } from '../loans/loan-dues.service';
import { LoansService } from '../loans/loans.service';
import { PrismaService } from '../prisma/prisma.service';

const ZERO = new Prisma.Decimal(0);
const NIL = '00000000-0000-0000-0000-000000000000';

/**
 * Role-aware summary (D-086). Money figures come from the same services as the balance, snapshots and reports; loan figures
 * come from the monthly dues, so nothing here is calculated a second way. Cash and loans owed are always separate fields.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balance: BalanceService,
    private readonly collections: CollectionsService,
    private readonly loans: LoansService,
    private readonly dues: LoanDuesService,
  ) {}

  async get(user: CurrentUser): Promise<DashboardDto> {
    const admin = user.roles.includes('ADMIN');
    const master = !admin && user.roles.includes('MASTER_MEMBER');
    const month = currentMonthIst();
    const today = todayIst();
    await this.collections.ensureMonth(user.societyId, month);

    // ---- loans in scope (dues are created lazily, so make sure they exist first)
    const loanScope: Prisma.LoanWhereInput = { AND: [this.loans.viewScope(user), { status: 'DISBURSED' }] };
    const running = await this.prisma.loan.findMany({ where: loanScope, select: { id: true, outstandingPrincipal: true } });
    for (const l of running) await this.dues.ensure(l.id);
    const dueWhere = (extra: Prisma.LoanDueWhereInput): Prisma.LoanDueWhereInput => ({ status: 'PENDING', loan: loanScope, ...extra });
    const sums = async (extra: Prisma.LoanDueWhereInput) => {
      const a = await this.prisma.loanDue.aggregate({ where: dueWhere(extra), _sum: { interestDue: true, principalDue: true }, _count: true });
      return { count: a._count, amount: (a._sum.interestDue ?? ZERO).plus(a._sum.principalDue ?? ZERO).toFixed(2) };
    };
    const overdue = await sums({ dueDate: { lt: toDate(today) } });
    const upcoming = await sums({ dueDate: { gte: toDate(today) } });

    // ---- contributions this month, for the members the viewer looks after
    const cWhere: Prisma.MonthlyCollectionWhereInput = { societyId: user.societyId, collectionMonth: toDate(month) };
    const [cSum, cPending] = await Promise.all([
      this.prisma.monthlyCollection.aggregate({ where: cWhere, _sum: { expectedAmount: true, paidAmount: true } }),
      this.prisma.monthlyCollection.aggregate({ where: { ...cWhere, status: 'PENDING' }, _sum: { expectedAmount: true, paidAmount: true }, _count: true }),
    ]);

    const dto: DashboardDto = {
      role: admin ? 'ADMIN' : master ? 'MASTER' : 'MEMBER',
      asOf: today,
      month,
      cash: null,
      loans: {
        running: running.length,
        principalOutstanding: running.reduce((a, l) => a.plus(l.outstandingPrincipal), ZERO).toFixed(2),
        overdueDues: overdue,
        upcomingDues: upcoming,
      },
      contributions: {
        expected: (cSum._sum.expectedAmount ?? ZERO).toFixed(2),
        paid: (cSum._sum.paidAmount ?? ZERO).toFixed(2),
        pendingMembers: cPending._count,
        pendingAmount: (cPending._sum.expectedAmount ?? ZERO).minus(cPending._sum.paidAmount ?? ZERO).toFixed(2),
      },
      thisMonth: null,
      waiting: null,
      assignedMembers: null,
      totalContributed: null,
      nextLoanDue: null,
    };

    // Everyone sees the whole society (D-089): the same figures, whoever is looking.
    const bal = await this.balance.balance(user.societyId);
    dto.cash = { cashBalance: bal.cashBalance, availableForLoans: bal.availableForLoans };
    const end = toYmd(new Date(toDate(addMonths(month, 1)).getTime() - 86_400_000));
    const p = await periodSummary(this.prisma, user.societyId, month, end);
    dto.thisMonth = {
      loanPrincipalReceived: p.emiPrincipal.toFixed(2),
      loanInterestReceived: p.emiInterest.toFixed(2),
      penalties: p.penalties.toFixed(2),
      otherIncome: p.otherIncome.toFixed(2),
      expenses: p.expenses.toFixed(2),
    };
    // Waiting claims are for the Admin only (D-090).
    if (admin) {
      const [contribution, loanPayment, requested] = await Promise.all([
        this.prisma.payment.count({ where: { societyId: user.societyId, status: 'PENDING_APPROVAL' } }),
        this.prisma.loanPayment.count({ where: { societyId: user.societyId, status: 'PENDING_APPROVAL' } }),
        this.prisma.loan.count({ where: { societyId: user.societyId, status: 'REQUESTED' } }),
      ]);
      dto.waiting = { contributionClaims: contribution, loanPaymentClaims: loanPayment, loanRequests: requested };
    }

    // Personal extras for a signed-in member (their own contributions and loans), shown in addition.
    if (user.memberId) {
      if (master) {
        dto.assignedMembers = await this.prisma.member.count({ where: { societyId: user.societyId, masterMemberId: user.memberId, status: 'ACTIVE' } });
      }
      const mine = await this.prisma.payment.aggregate({
        where: { societyId: user.societyId, memberId: user.memberId, status: 'CONFIRMED', paymentType: 'COLLECTION' },
        _sum: { amount: true },
      });
      dto.totalContributed = (mine._sum.amount ?? ZERO).toFixed(2);
      const next = await this.prisma.loanDue.findFirst({
        where: dueWhere({ loan: { AND: [loanScope, { beneficiaryMemberId: user.memberId }] } }),
        orderBy: [{ dueDate: 'asc' }],
        include: { loan: { select: { loanNumber: true } } },
      });
      dto.nextLoanDue = next ? { loanNumber: next.loan.loanNumber, dueDate: toYmd(next.dueDate), amount: next.interestDue.plus(next.principalDue).toFixed(2) } : null;
    }
    return dto;
  }
}
