import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser, MemberHistoryDto, MemberHistoryEntryDto, ReportCell, ReportColumn, ReportTableDto } from '@society/shared';
import { CollectionsService } from '../collections/collections.service';
import { addMonths, currentMonthIst, daysBetween, toDate, toYmd, todayIst } from '../common/dates';
import { AppError } from '../common/errors';
import { periodSummary } from '../ledger/balance.service';
import { LoanDuesService, loanPenalty } from '../loans/loan-dues.service';
import { LoanSettingsService } from '../loans/loan-settings.service';
import { MembersService } from '../members/members.service';
import { PrismaService } from '../prisma/prisma.service';

const ZERO = new Prisma.Decimal(0);
const money = (d: Prisma.Decimal | null | undefined) => (d ?? ZERO).toFixed(2);
type Row = Record<string, ReportCell>;

const col = (key: string, label: string, kind: ReportColumn['kind'] = 'text'): ReportColumn => ({ key, label, kind });
const monthEnd = (month: string) => toYmd(new Date(toDate(addMonths(month, 1)).getTime() - 86_400_000));

/** Totals row: sums the given money/int columns, leaves the rest empty and puts a label in the first column. */
function withTotals(columns: ReportColumn[], rows: Row[], sumKeys: string[]): Row {
  const out: Row = {};
  columns.forEach((c, i) => (out[c.key] = i === 0 ? 'Total' : null));
  for (const k of sumKeys) {
    const kind = columns.find((c) => c.key === k)!.kind;
    const sum = rows.reduce((a, r) => a.plus(new Prisma.Decimal(String(r[k] ?? 0))), ZERO);
    out[k] = kind === 'int' ? sum.toNumber() : sum.toFixed(2);
  }
  return out;
}

/**
 * Reports (D-087). Every report is a table (columns, rows, totals) that the app renders generically.
 * Money comes from the ledger via the same period summary as snapshots, and from the same dues/payments tables as the
 * dashboard, so totals can never disagree with the balance.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly collections: CollectionsService,
    private readonly dues: LoanDuesService,
    private readonly loanSettings: LoanSettingsService,
    private readonly members: MembersService,
  ) {}

  private month(m: string | undefined): string {
    const month = m ? `${m}-01` : currentMonthIst();
    if (month > currentMonthIst()) throw new AppError('month_in_future', 'Choose this month or an earlier one', HttpStatus.UNPROCESSABLE_ENTITY);
    return month;
  }

  private async ensureAllDues(societyId: string) {
    const running = await this.prisma.loan.findMany({ where: { societyId, status: 'DISBURSED' }, select: { id: true } });
    for (const l of running) await this.dues.ensure(l.id);
  }

  // ---------------------------------------------------------------- income / expense / cash

  async monthly(societyId: string, monthParam?: string): Promise<ReportTableDto> {
    const month = this.month(monthParam);
    const p = await periodSummary(this.prisma, societyId, month, monthEnd(month));
    const columns = [col('line', 'Item'), col('money_in', 'Money in', 'money'), col('money_out', 'Money out', 'money')];
    const line = (label: string, inn: Prisma.Decimal | null, out: Prisma.Decimal | null): Row => ({ line: label, money_in: inn ? inn.toFixed(2) : null, money_out: out ? out.toFixed(2) : null });
    const rows: Row[] = [
      line('Cash at start of month', p.opening, null),
      line('Monthly contributions', p.collections, null),
      line('Late penalties', p.penalties, null),
      line('Loan principal received', p.emiPrincipal, null),
      line('Loan interest received', p.emiInterest, null),
      line('Other income', p.otherIncome, null),
      line('Loans paid out', null, p.loansDisbursed),
      line('Expenses', null, p.expenses),
    ];
    const byCategory = await this.prisma.expense.groupBy({
      by: ['categoryId'],
      where: { societyId, status: 'POSTED', expenseDate: { gte: toDate(month), lte: toDate(monthEnd(month)) } },
      _sum: { amount: true },
    });
    if (byCategory.length) {
      const names = new Map((await this.prisma.expenseCategory.findMany({ where: { societyId } })).map((c) => [c.id, c.name]));
      for (const c of byCategory) rows.push(line(`   of which ${names.get(c.categoryId) ?? 'Other'}`, null, c._sum.amount ?? ZERO));
    }
    rows.push(line('Other payments', null, p.otherPayments));
    if (!p.openingBalanceEntries.isZero()) rows.push(line('Opening balance entered', p.openingBalanceEntries, null));
    if (!p.adjustments.isZero()) rows.push(line('Adjustments (net)', p.adjustments.gt(0) ? p.adjustments : null, p.adjustments.lt(0) ? p.adjustments.abs() : null));
    if (!p.reversals.isZero()) rows.push(line('Reversals (net)', p.reversals.gt(0) ? p.reversals : null, p.reversals.lt(0) ? p.reversals.abs() : null));
    rows.push({ line: 'Cash at end of month', money_in: p.closing.toFixed(2), money_out: null });
    return { title: 'Income, expenses and cash', subtitle: month.slice(0, 7), columns, rows, totals: null };
  }

  async annual(societyId: string, yearParam?: string): Promise<ReportTableDto> {
    const year = Number(yearParam ?? currentMonthIst().slice(0, 4));
    const columns = [
      col('month', 'Month'),
      col('opening', 'Cash at start', 'money'),
      col('income', 'Money in', 'money'),
      col('loans_out', 'Loans paid out', 'money'),
      col('expenses', 'Expenses', 'money'),
      col('closing', 'Cash at end', 'money'),
    ];
    const rows: Row[] = [];
    for (let m = 1; m <= 12; m++) {
      const start = `${year}-${String(m).padStart(2, '0')}-01`;
      if (start > currentMonthIst()) break;
      const p = await periodSummary(this.prisma, societyId, start, monthEnd(start));
      const inn = p.collections.plus(p.penalties).plus(p.emiPrincipal).plus(p.emiInterest).plus(p.otherIncome);
      rows.push({ month: start.slice(0, 7), opening: p.opening.toFixed(2), income: inn.toFixed(2), loans_out: p.loansDisbursed.toFixed(2), expenses: p.expenses.plus(p.otherPayments).toFixed(2), closing: p.closing.toFixed(2) });
    }
    const totals = withTotals(columns, rows, ['income', 'loans_out', 'expenses']);
    return { title: 'Annual summary', subtitle: String(year), columns, rows, totals };
  }

  // ---------------------------------------------------------------- members

  async membersReport(user: CurrentUser, monthParam?: string): Promise<ReportTableDto> {
    const month = this.month(monthParam);
    await this.collections.ensureMonth(user.societyId, month);
    await this.ensureAllDues(user.societyId);
    const members = await this.prisma.member.findMany({
      where: { AND: [this.members.scopeWhere(user), { status: 'ACTIVE' }] },
      include: { master: { select: { name: true } } },
      orderBy: { memberCode: 'asc' },
    });
    const ids = members.map((m) => m.id);
    const cols = await this.prisma.monthlyCollection.findMany({ where: { societyId: user.societyId, collectionMonth: toDate(month), memberId: { in: ids } } });
    const byMember = new Map(cols.map((c) => [c.memberId, c]));
    const loans = await this.prisma.loan.findMany({ where: { societyId: user.societyId, status: 'DISBURSED', beneficiaryMemberId: { in: ids } }, select: { id: true, beneficiaryMemberId: true, outstandingPrincipal: true } });
    const overdue = await this.prisma.loanDue.findMany({ where: { societyId: user.societyId, status: 'PENDING', dueDate: { lt: toDate(todayIst()) }, loan: { status: 'DISBURSED', beneficiaryMemberId: { in: ids } } }, select: { interestDue: true, principalDue: true, loan: { select: { beneficiaryMemberId: true } } } });
    const owed = new Map<string, Prisma.Decimal>();
    for (const l of loans) owed.set(l.beneficiaryMemberId, (owed.get(l.beneficiaryMemberId) ?? ZERO).plus(l.outstandingPrincipal));
    const late = new Map<string, Prisma.Decimal>();
    for (const d of overdue) late.set(d.loan.beneficiaryMemberId, (late.get(d.loan.beneficiaryMemberId) ?? ZERO).plus(d.interestDue).plus(d.principalDue));

    const columns = [
      col('code', 'Member'), col('name', 'Name'), col('master', 'Master'),
      col('expected', 'Contribution due', 'money'), col('paid', 'Contribution paid', 'money'), col('status', 'Contribution status'),
      col('loan_owed', 'Loan principal owed', 'money'), col('loan_overdue', 'Loan dues overdue', 'money'),
    ];
    const rows: Row[] = members.map((m) => {
      const c = byMember.get(m.id);
      return {
        code: m.memberCode, name: m.name, master: m.master?.name ?? null,
        expected: c ? c.expectedAmount.toFixed(2) : null, paid: c ? c.paidAmount.toFixed(2) : null, status: c ? (c.status === 'PAID' ? 'Paid' : 'Pending') : 'Not due',
        loan_owed: money(owed.get(m.id)), loan_overdue: money(late.get(m.id)),
      };
    });
    return { title: 'Member-wise report', subtitle: month.slice(0, 7), columns, rows, totals: withTotals(columns, rows, ['expected', 'paid', 'loan_owed', 'loan_overdue']) };
  }

  // ---------------------------------------------------------------- loans

  async loansReport(societyId: string, status?: string): Promise<ReportTableDto> {
    await this.ensureAllDues(societyId);
    const loans = await this.prisma.loan.findMany({
      where: { societyId, ...(status ? { status: status as never } : {}) },
      include: { beneficiary: { select: { memberCode: true, name: true } }, master: { select: { name: true } } },
      orderBy: { loanNumber: 'asc' },
    });
    const ids = loans.map((l) => l.id);
    const paid = await this.prisma.loanPayment.groupBy({ by: ['loanId'], where: { loanId: { in: ids }, status: 'CONFIRMED' }, _sum: { principalAmount: true, interestAmount: true, penaltyAmount: true } });
    const paidBy = new Map(paid.map((p) => [p.loanId, p._sum]));
    const overdue = await this.prisma.loanDue.groupBy({ by: ['loanId'], where: { loanId: { in: ids }, status: 'PENDING', dueDate: { lt: toDate(todayIst()) } }, _sum: { interestDue: true, principalDue: true } });
    const lateBy = new Map(overdue.map((o) => [o.loanId, (o._sum.interestDue ?? ZERO).plus(o._sum.principalDue ?? ZERO)]));

    const columns = [
      col('loan', 'Loan'), col('member', 'Member'), col('master', 'Responsible master'), col('accounts', 'Accounts', 'int'),
      col('amount', 'Loan amount', 'money'), col('status', 'Status'), col('paid_out', 'Paid out on', 'date'),
      col('principal_repaid', 'Principal repaid', 'money'), col('interest_paid', 'Interest paid', 'money'), col('penalty_paid', 'Penalty paid', 'money'),
      col('owed', 'Principal owed', 'money'), col('overdue', 'Dues overdue', 'money'),
    ];
    const rows: Row[] = loans.map((l) => {
      const p = paidBy.get(l.id);
      return {
        loan: l.loanNumber, member: `${l.beneficiary.memberCode} ${l.beneficiary.name}`, master: l.master.name, accounts: l.accountCount,
        amount: l.principalAmount.toFixed(2), status: l.status, paid_out: l.disbursementDate ? toYmd(l.disbursementDate) : null,
        principal_repaid: money(p?.principalAmount), interest_paid: money(p?.interestAmount), penalty_paid: money(p?.penaltyAmount),
        owed: l.status === 'DISBURSED' ? l.outstandingPrincipal.toFixed(2) : '0.00', overdue: money(lateBy.get(l.id)),
      };
    });
    return { title: 'Loan register', subtitle: status ?? 'All loans', columns, rows, totals: withTotals(columns, rows, ['accounts', 'amount', 'principal_repaid', 'interest_paid', 'penalty_paid', 'owed', 'overdue']) };
  }

  // ---------------------------------------------------------------- EMI

  async emiReport(societyId: string, monthParam?: string): Promise<ReportTableDto> {
    const month = this.month(monthParam);
    await this.ensureAllDues(societyId);
    const perDay = await this.loanSettings.penaltyPerAccountPerDay(societyId);
    const today = todayIst();
    const dues = await this.prisma.loanDue.findMany({
      where: { societyId, dueMonth: toDate(month), status: { in: ['PENDING', 'PAID'] } },
      include: { loan: { select: { loanNumber: true, beneficiary: { select: { memberCode: true, name: true } }, master: { select: { name: true } } } } },
      orderBy: { loan: { loanNumber: 'asc' } },
    });
    const columns = [
      col('loan', 'Loan'), col('member', 'Member'), col('master', 'Responsible master'), col('due_date', 'Due date', 'date'), col('status', 'Status'),
      col('interest', 'Interest', 'money'), col('principal', 'Principal', 'money'), col('penalty', 'Penalty', 'money'), col('days_late', 'Days late', 'int'),
    ];
    const rows: Row[] = dues.map((d) => {
      const dueDate = toYmd(d.dueDate);
      const paid = d.status === 'PAID';
      const late = paid ? 0 : Math.max(0, daysBetween(dueDate, today));
      return {
        loan: d.loan.loanNumber, member: `${d.loan.beneficiary.memberCode} ${d.loan.beneficiary.name}`, master: d.loan.master.name, due_date: dueDate,
        status: paid ? 'Paid' : late > 0 ? 'Overdue' : 'Pending',
        interest: (paid ? d.interestPaid : d.interestDue).toFixed(2), principal: (paid ? d.principalPaid : d.principalDue).toFixed(2),
        penalty: (paid ? d.penaltyPaid : loanPenalty(d.dueDate, today, perDay, d.accountCount).amount).toFixed(2), days_late: late,
      };
    });
    return { title: 'Loan payments (EMI)', subtitle: month.slice(0, 7), columns, rows, totals: withTotals(columns, rows, ['interest', 'principal', 'penalty']) };
  }

  // ---------------------------------------------------------------- masters

  async mastersReport(user: CurrentUser): Promise<ReportTableDto> {
    const month = currentMonthIst();
    await this.collections.ensureMonth(user.societyId, month);
    await this.ensureAllDues(user.societyId);
    const masters = await this.prisma.member.findMany({
      where: { societyId: user.societyId, isMaster: true, status: 'ACTIVE' },
      orderBy: { memberCode: 'asc' },
    });
    const ids = masters.map((m) => m.id);
    const assigned = await this.prisma.member.groupBy({ by: ['masterMemberId'], where: { societyId: user.societyId, masterMemberId: { in: ids }, status: 'ACTIVE' }, _count: true });
    const pending = await this.prisma.monthlyCollection.findMany({ where: { societyId: user.societyId, collectionMonth: toDate(month), status: 'PENDING', member: { masterMemberId: { in: ids } } }, select: { expectedAmount: true, paidAmount: true, member: { select: { masterMemberId: true } } } });
    const loans = await this.prisma.loan.findMany({ where: { societyId: user.societyId, status: 'DISBURSED', responsibleMasterId: { in: ids } }, select: { responsibleMasterId: true, outstandingPrincipal: true } });
    const dues = await this.prisma.loanDue.findMany({ where: { societyId: user.societyId, status: 'PENDING', loan: { status: 'DISBURSED', responsibleMasterId: { in: ids } } }, select: { dueDate: true, interestDue: true, principalDue: true, loan: { select: { responsibleMasterId: true } } } });
    const today = toDate(todayIst());

    const columns = [
      col('master', 'Master'), col('members', 'Members', 'int'),
      col('pending_count', 'Members yet to pay this month', 'int'), col('pending_amount', 'Contributions pending', 'money'),
      col('loans', 'Loans responsible for', 'int'), col('owed', 'Loan principal owed', 'money'),
      col('overdue', 'Loan dues overdue', 'money'), col('upcoming', 'Loan dues upcoming', 'money'),
    ];
    const rows: Row[] = masters.map((m) => {
      const pend = pending.filter((p) => p.member.masterMemberId === m.id);
      const mine = loans.filter((l) => l.responsibleMasterId === m.id);
      const md = dues.filter((d) => d.loan.responsibleMasterId === m.id);
      const sum = (xs: typeof md) => xs.reduce((a, d) => a.plus(d.interestDue).plus(d.principalDue), ZERO);
      return {
        master: `${m.memberCode} ${m.name}`, members: assigned.find((a) => a.masterMemberId === m.id)?._count ?? 0,
        pending_count: pend.length, pending_amount: pend.reduce((a, p) => a.plus(p.expectedAmount).minus(p.paidAmount), ZERO).toFixed(2),
        loans: mine.length, owed: mine.reduce((a, l) => a.plus(l.outstandingPrincipal), ZERO).toFixed(2),
        overdue: sum(md.filter((d) => d.dueDate < today)).toFixed(2), upcoming: sum(md.filter((d) => d.dueDate >= today)).toFixed(2),
      };
    });
    return { title: 'Master-wise liability', subtitle: month.slice(0, 7), columns, rows, totals: withTotals(columns, rows, ['members', 'pending_count', 'pending_amount', 'loans', 'owed', 'overdue', 'upcoming']) };
  }

  // ---------------------------------------------------------------- member history

  async memberHistory(user: CurrentUser, memberId: string, from?: string, to?: string): Promise<MemberHistoryDto> {
    const member = await this.prisma.member.findFirst({ where: { AND: [this.members.scopeWhere(user), { id: memberId }] }, select: { id: true, name: true, memberCode: true } });
    if (!member) throw new AppError('not_found', 'Member not found', HttpStatus.NOT_FOUND);
    const range = from || to ? { gte: from ? toDate(from) : undefined, lte: to ? toDate(to) : undefined } : undefined;
    const [payments, loanPayments, loans] = await Promise.all([
      this.prisma.payment.findMany({ where: { societyId: user.societyId, memberId, status: 'CONFIRMED', paymentType: 'COLLECTION', ...(range ? { paymentDate: range } : {}) }, include: { collection: { select: { collectionMonth: true } } } }),
      this.prisma.loanPayment.findMany({ where: { societyId: user.societyId, memberId, status: 'CONFIRMED', ...(range ? { paymentDate: range } : {}) }, include: { loan: { select: { loanNumber: true } }, due: { select: { dueMonth: true } } } }),
      this.prisma.loan.findMany({ where: { societyId: user.societyId, beneficiaryMemberId: memberId, disbursementDate: range ? range : { not: null } }, select: { loanNumber: true, principalAmount: true, disbursementDate: true, status: true, outstandingPrincipal: true } }),
    ]);
    const entries: MemberHistoryEntryDto[] = [];
    let contributed = ZERO, penalties = ZERO, repaid = ZERO, interest = ZERO, received = ZERO;
    for (const p of payments) {
      contributed = contributed.plus(p.amount);
      penalties = penalties.plus(p.penaltyAmount);
      const m = p.collection ? toYmd(p.collection.collectionMonth).slice(0, 7) : '';
      entries.push({ date: toYmd(p.paymentDate), kind: 'CONTRIBUTION', description: `Contribution ${m}`.trim(), amount: p.amount.toFixed(2), reference: p.transactionReference });
      if (p.penaltyAmount.gt(0)) entries.push({ date: toYmd(p.paymentDate), kind: 'PENALTY', description: `Late penalty ${m}`.trim(), amount: p.penaltyAmount.toFixed(2), reference: null });
    }
    for (const p of loanPayments) {
      repaid = repaid.plus(p.principalAmount);
      interest = interest.plus(p.interestAmount);
      penalties = penalties.plus(p.penaltyAmount);
      entries.push({ date: toYmd(p.paymentDate), kind: 'LOAN_PAYMENT', description: `Loan ${p.loan.loanNumber} ${toYmd(p.due.dueMonth).slice(0, 7)}${p.foreclosure ? ' (closed early)' : ''}`, amount: p.principalAmount.plus(p.interestAmount).toFixed(2), reference: p.transactionReference });
      if (p.penaltyAmount.gt(0)) entries.push({ date: toYmd(p.paymentDate), kind: 'PENALTY', description: `Loan late penalty ${p.loan.loanNumber}`, amount: p.penaltyAmount.toFixed(2), reference: null });
    }
    let owedNow = ZERO;
    for (const l of loans) {
      received = received.plus(l.principalAmount);
      if (l.status === 'DISBURSED') owedNow = owedNow.plus(l.outstandingPrincipal);
      entries.push({ date: toYmd(l.disbursementDate!), kind: 'LOAN_PAID_OUT', description: `Loan ${l.loanNumber} paid out`, amount: l.principalAmount.negated().toFixed(2), reference: null });
    }
    entries.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return {
      member,
      totals: { contributed: contributed.toFixed(2), penaltiesPaid: penalties.toFixed(2), loansReceived: received.toFixed(2), principalRepaid: repaid.toFixed(2), interestPaid: interest.toFixed(2), loanPrincipalOutstanding: owedNow.toFixed(2) },
      entries,
    };
  }
}
