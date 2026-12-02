import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CancelLoanInput,
  CreateLoanInput,
  CurrentUser,
  DisburseLoanInput,
  LoanCashPositionDto,
  LoanDetailDto,
  LoanDto,
  LoanListQuery,
  LoanRestructureDto,
  LoanStatus,
  Paginated,
  RejectLoanInput,
  RestructureLoanInput,
  UpdateLoanInput,
} from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { addMonths, dayOfMonth, toDate, toYmd, todayIst } from '../common/dates';
import { AppError } from '../common/errors';
import { LedgerService } from '../ledger/ledger.service';
import { LoanSettingsService } from './loan-settings.service';
import { PrismaService } from '../prisma/prisma.service';

const loanInclude = {
  beneficiary: { select: { id: true, name: true, memberCode: true } },
  master: { select: { id: true, name: true, memberCode: true } },
} satisfies Prisma.LoanInclude;

type LoanRow = Prisma.LoanGetPayload<{ include: typeof loanInclude }>;
type Client = { ip?: string | null };

/** Allowed status moves (D-063). Anything else is a 409. CLOSED is reached in Phase 5 when the principal is repaid. */
export const LOAN_TRANSITIONS: Record<LoanStatus, LoanStatus[]> = {
  REQUESTED: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['DISBURSED', 'CANCELLED'],
  DISBURSED: ['CLOSED'],
  REJECTED: [],
  CANCELLED: [],
  CLOSED: [],
};

const notFound = () => new AppError('not_found', 'Loan not found', HttpStatus.NOT_FOUND);

/** Months needed when only the minimum EMI is paid: ceil(principal / EMI). */
export const installmentsFor = (principal: Prisma.Decimal, emi: Prisma.Decimal): number => principal.div(emi).ceil().toNumber();

/** Interest for one month = outstanding principal × monthly rate %, rounded half-up to paise (D-059). */
export const monthlyInterest = (outstanding: Prisma.Decimal, ratePercent: Prisma.Decimal): Prisma.Decimal =>
  outstanding.mul(ratePercent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

function toDto(l: LoanRow): LoanDto {
  const outstanding = l.status === 'DISBURSED' ? l.principalAmount : new Prisma.Decimal(0);
  return {
    id: l.id,
    loanNumber: l.loanNumber,
    beneficiary: l.beneficiary,
    responsibleMaster: l.master,
    principalAmount: l.principalAmount.toFixed(2),
    emiAmount: l.emiAmount.toFixed(2),
    interestRateMonthly: l.interestRateMonthly.toFixed(2),
    expectedInstallments: l.totalInstallments,
    outstandingPrincipal: outstanding.toFixed(2),
    monthlyInterest: monthlyInterest(outstanding, l.interestRateMonthly).toFixed(2),
    status: l.status,
    loanDate: toYmd(l.loanDate),
    firstDueDate: l.firstDueDate ? toYmd(l.firstDueDate) : null,
    disbursementDate: l.disbursementDate ? toYmd(l.disbursementDate) : null,
    notes: l.notes,
    requestedAt: l.createdAt.toISOString(),
    approvedAt: l.approvedAt ? l.approvedAt.toISOString() : null,
    disbursedAt: l.disbursedAt ? l.disbursedAt.toISOString() : null,
    rejectionReason: l.rejectionReason,
    cancellationReason: l.cancellationReason,
  };
}

/**
 * Loans (Phase 4). Only the Admin creates, approves and disburses (D-061). Money moves exactly once: at disbursement,
 * inside one transaction that checks the cash balance under a society-wide lock and posts the ledger entry (D-062).
 * Every change is audited in the same transaction.
 */
@Injectable()
export class LoansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly settings: LoanSettingsService,
  ) {}

  // ---------------------------------------------------------------- reads

  private scopeWhere(user: CurrentUser): Prisma.LoanWhereInput {
    const base: Prisma.LoanWhereInput = { societyId: user.societyId };
    if (user.roles.includes('ADMIN')) return base;
    if (!user.memberId) return { ...base, id: { in: [] } };
    const ors: Prisma.LoanWhereInput[] = [{ beneficiaryMemberId: user.memberId }];
    if (user.roles.includes('MASTER_MEMBER')) {
      ors.push({ responsibleMasterId: user.memberId }, { beneficiary: { masterMemberId: user.memberId } });
    }
    return { ...base, OR: ors };
  }

  async list(user: CurrentUser, query: LoanListQuery): Promise<Paginated<LoanDto>> {
    const where: Prisma.LoanWhereInput = {
      AND: [this.scopeWhere(user), query.status ? { status: query.status } : {}, query.memberId ? { beneficiaryMemberId: query.memberId } : {}],
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.loan.count({ where }),
      this.prisma.loan.findMany({
        where,
        include: loanInclude,
        orderBy: [{ createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { data: rows.map(toDto), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  async get(user: CurrentUser, id: string): Promise<LoanDetailDto> {
    const row = await this.prisma.loan.findFirst({ where: { AND: [this.scopeWhere(user), { id }] }, include: loanInclude });
    if (!row) throw notFound();
    const history = await this.prisma.loanRestructure.findMany({ where: { loanId: id }, orderBy: { createdAt: 'desc' } });
    const restructures: LoanRestructureDto[] = history.map((h) => ({
      id: h.id,
      reason: h.reason,
      changedAt: h.createdAt.toISOString(),
      changedBy: h.changedBy,
      changes: h.changes as LoanRestructureDto['changes'],
    }));
    return { ...toDto(row), restructures };
  }

  async cashPosition(societyId: string): Promise<LoanCashPositionDto> {
    return { availableCash: (await this.ledger.cashBalance(societyId)).toFixed(2) };
  }

  // ---------------------------------------------------------------- create / edit

  /** The beneficiary must be ACTIVE; the responsible master an ACTIVE master other than the beneficiary. */
  private async resolveParties(tx: Prisma.TransactionClient, societyId: string, beneficiaryId: string, masterId?: string) {
    const beneficiary = await tx.member.findFirst({ where: { id: beneficiaryId, societyId } });
    if (!beneficiary) throw new AppError('member_not_found', 'Member not found', HttpStatus.NOT_FOUND);
    if (beneficiary.status !== 'ACTIVE') throw new AppError('member_inactive', 'This member is inactive');
    const wanted = masterId ?? beneficiary.masterMemberId;
    if (!wanted) throw new AppError('master_required', 'This member has no master. Choose the responsible master for the loan.');
    if (wanted === beneficiaryId) throw new AppError('self_master', 'The responsible master cannot be the borrower');
    const master = await tx.member.findFirst({ where: { id: wanted, societyId } });
    if (!master) throw new AppError('master_not_found', 'Master member not found', HttpStatus.NOT_FOUND);
    if (master.status !== 'ACTIVE') throw new AppError('master_inactive', 'The master member is inactive');
    if (!master.isMaster) throw new AppError('not_a_master', 'The responsible person must be a master member');
    return { beneficiary, master };
  }

  private assertTerms(principal: Prisma.Decimal, emi: Prisma.Decimal, firstDueDate: string | undefined | null, notBefore?: string) {
    if (emi.gt(principal)) throw new AppError('emi_exceeds_principal', 'The monthly principal (EMI) cannot be more than the loan amount');
    if (firstDueDate && notBefore && firstDueDate <= notBefore) {
      throw new AppError('first_due_too_early', 'The first due date must be after the loan date');
    }
  }

  private async nextLoanNumber(tx: Prisma.TransactionClient, societyId: string): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`loan_no:${societyId}`}))`;
    const year = todayIst().slice(0, 4);
    const last = await tx.loan.findFirst({
      where: { societyId, loanNumber: { startsWith: `L-${year}-` } },
      orderBy: { loanNumber: 'desc' },
      select: { loanNumber: true },
    });
    const n = last ? parseInt(last.loanNumber.split('-')[2], 10) + 1 : 1;
    return `L-${year}-${String(n).padStart(4, '0')}`;
  }

  async create(actor: CurrentUser, input: CreateLoanInput, client: Client): Promise<LoanDto> {
    const principal = new Prisma.Decimal(input.principalAmount);
    const emi = new Prisma.Decimal(input.emiAmount);
    const today = todayIst();
    this.assertTerms(principal, emi, input.firstDueDate, today);
    const rate = input.interestRateMonthly ?? (await this.settings.interestRate(actor.societyId)).toFixed(2);

    return this.prisma.$transaction(async (tx) => {
      const { beneficiary, master } = await this.resolveParties(tx, actor.societyId, input.beneficiaryMemberId, input.responsibleMasterMemberId);
      const created = await tx.loan.create({
        data: {
          societyId: actor.societyId,
          loanNumber: await this.nextLoanNumber(tx, actor.societyId),
          beneficiaryMemberId: beneficiary.id,
          responsibleMasterId: master.id,
          principalAmount: principal,
          emiAmount: emi,
          interestRateMonthly: new Prisma.Decimal(rate),
          totalInstallments: installmentsFor(principal, emi),
          loanDate: toDate(today),
          firstDueDate: input.firstDueDate ? toDate(input.firstDueDate) : null,
          notes: input.notes || null,
          requestedBy: actor.id,
        },
        include: loanInclude,
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'loan.create', recordType: 'loan', recordId: created.id, after: toDto(created), ip: client.ip },
        tx,
      );
      return toDto(created);
    });
  }

  /** Locks the loan row and returns it; every state change goes through this so concurrent actions are serialized. */
  private async lock(tx: Prisma.TransactionClient, actor: CurrentUser, id: string) {
    await tx.$queryRaw`SELECT id FROM loans WHERE id = ${id}::uuid AND society_id = ${actor.societyId}::uuid FOR UPDATE`;
    const loan = await tx.loan.findFirst({ where: { id, societyId: actor.societyId }, include: loanInclude });
    if (!loan) throw notFound();
    return loan;
  }

  private assertMove(from: LoanStatus, to: LoanStatus) {
    if (!LOAN_TRANSITIONS[from].includes(to)) {
      throw new AppError('invalid_transition', `A loan that is ${from.toLowerCase()} cannot become ${to.toLowerCase()}`, HttpStatus.CONFLICT);
    }
  }

  async update(actor: CurrentUser, id: string, input: UpdateLoanInput, client: Client): Promise<LoanDto> {
    return this.prisma.$transaction(async (tx) => {
      const loan = await this.lock(tx, actor, id);
      if (loan.status !== 'REQUESTED') {
        throw new AppError('not_editable', 'Only a loan that is still requested can be edited. Use restructure after approval.', HttpStatus.CONFLICT);
      }
      const principal = input.principalAmount ? new Prisma.Decimal(input.principalAmount) : loan.principalAmount;
      const emi = input.emiAmount ? new Prisma.Decimal(input.emiAmount) : loan.emiAmount;
      const firstDue = input.firstDueDate ?? (loan.firstDueDate ? toYmd(loan.firstDueDate) : null);
      this.assertTerms(principal, emi, firstDue, toYmd(loan.loanDate));
      const masterId = input.responsibleMasterMemberId ?? loan.responsibleMasterId;
      await this.resolveParties(tx, actor.societyId, loan.beneficiaryMemberId, masterId);

      const updated = await tx.loan.update({
        where: { id },
        data: {
          principalAmount: principal,
          emiAmount: emi,
          interestRateMonthly: input.interestRateMonthly ? new Prisma.Decimal(input.interestRateMonthly) : undefined,
          totalInstallments: installmentsFor(principal, emi),
          firstDueDate: firstDue ? toDate(firstDue) : null,
          responsibleMasterId: masterId,
          notes: input.notes === undefined ? undefined : input.notes || null,
        },
        include: loanInclude,
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'loan.update', recordType: 'loan', recordId: id, before: toDto(loan), after: toDto(updated), ip: client.ip },
        tx,
      );
      return toDto(updated);
    });
  }

  // ---------------------------------------------------------------- state changes

  private async move(
    actor: CurrentUser,
    id: string,
    to: LoanStatus,
    action: string,
    data: Prisma.LoanUncheckedUpdateInput,
    client: Client,
  ): Promise<LoanDto> {
    return this.prisma.$transaction(async (tx) => {
      const loan = await this.lock(tx, actor, id);
      this.assertMove(loan.status, to);
      const updated = await tx.loan.update({ where: { id }, data: { status: to, ...data }, include: loanInclude });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action, recordType: 'loan', recordId: id, before: toDto(loan), after: toDto(updated), ip: client.ip },
        tx,
      );
      return toDto(updated);
    });
  }

  /** Approval does not move money (D-062); it only authorises a later disbursement. */
  approve(actor: CurrentUser, id: string, client: Client): Promise<LoanDto> {
    return this.move(actor, id, 'APPROVED', 'loan.approve', { approvedBy: actor.id, approvedAt: new Date() }, client);
  }

  reject(actor: CurrentUser, id: string, input: RejectLoanInput, client: Client): Promise<LoanDto> {
    return this.move(actor, id, 'REJECTED', 'loan.reject', { rejectionReason: input.reason }, client);
  }

  cancel(actor: CurrentUser, id: string, input: CancelLoanInput, client: Client): Promise<LoanDto> {
    return this.move(actor, id, 'CANCELLED', 'loan.cancel', { cancellationReason: input.reason }, client);
  }

  /**
   * Pays the loan out. One transaction: serialize against other cash movements, lock the loan, require APPROVED,
   * check cash >= principal, post the LOAN_DISBURSEMENT ledger entry, mark DISBURSED. A retry or a double tap finds the
   * loan already DISBURSED and gets 409, so money can never leave twice.
   */
  async disburse(actor: CurrentUser, id: string, input: DisburseLoanInput, client: Client): Promise<LoanDto> {
    const today = todayIst();
    const date = input.disbursementDate ?? today;
    if (date > today) throw new AppError('future_date', 'The disbursement date cannot be in the future');
    const dueDay = await this.settings.dueDay(actor.societyId);

    return this.prisma.$transaction(async (tx) => {
      await this.ledger.lockCash(tx, actor.societyId);
      const loan = await this.lock(tx, actor, id);
      this.assertMove(loan.status, 'DISBURSED');

      const cash = await this.ledger.cashBalance(actor.societyId, tx);
      if (cash.lt(loan.principalAmount)) {
        throw new AppError('insufficient_cash', `Not enough cash to disburse this loan. Available ₹${cash.toFixed(2)}, loan ₹${loan.principalAmount.toFixed(2)}.`, HttpStatus.UNPROCESSABLE_ENTITY);
      }
      const firstDue = loan.firstDueDate ? toYmd(loan.firstDueDate) : dayOfMonth(addMonths(`${date.slice(0, 7)}-01`, 1), dueDay);
      if (firstDue <= date) throw new AppError('first_due_too_early', 'The first due date must be after the disbursement date');

      const entry = await this.ledger.post(
        {
          societyId: actor.societyId,
          type: 'LOAN_DISBURSEMENT',
          direction: 'OUT',
          amount: loan.principalAmount.toFixed(2),
          transactionDate: date,
          referenceType: 'loan',
          referenceId: loan.id,
          description: `Loan ${loan.loanNumber} to ${loan.beneficiary.name}`,
          createdBy: actor.id,
        },
        tx,
      );
      const updated = await tx.loan.update({
        where: { id },
        data: {
          status: 'DISBURSED',
          disbursementDate: toDate(date),
          disbursedBy: actor.id,
          disbursedAt: new Date(),
          firstDueDate: toDate(firstDue),
          disbursementLedgerTxId: entry.id,
        },
        include: loanInclude,
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'loan.disburse', recordType: 'loan', recordId: id, before: toDto(loan), after: toDto(updated), ip: client.ip },
        tx,
      );
      return toDto(updated);
    });
  }

  /** Change the terms of an approved or disbursed loan. History is kept; paid history is never touched (D-060). */
  async restructure(actor: CurrentUser, id: string, input: RestructureLoanInput, client: Client): Promise<LoanDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const loan = await this.lock(tx, actor, id);
      if (loan.status !== 'APPROVED' && loan.status !== 'DISBURSED') {
        throw new AppError('not_restructurable', 'Only an approved or disbursed loan can be restructured', HttpStatus.CONFLICT);
      }
      if (input.principalAmount && loan.status !== 'APPROVED') {
        throw new AppError('principal_locked', 'The loan amount cannot change after the money was disbursed');
      }
      const principal = input.principalAmount ? new Prisma.Decimal(input.principalAmount) : loan.principalAmount;
      const emi = input.emiAmount ? new Prisma.Decimal(input.emiAmount) : loan.emiAmount;
      const rate = input.interestRateMonthly ? new Prisma.Decimal(input.interestRateMonthly) : loan.interestRateMonthly;
      const firstDue = input.firstDueDate ?? (loan.firstDueDate ? toYmd(loan.firstDueDate) : null);
      this.assertTerms(principal, emi, firstDue, loan.disbursementDate ? toYmd(loan.disbursementDate) : toYmd(loan.loanDate));
      const masterId = input.responsibleMasterMemberId ?? loan.responsibleMasterId;
      if (masterId !== loan.responsibleMasterId) await this.resolveParties(tx, actor.societyId, loan.beneficiaryMemberId, masterId);

      const changes: LoanRestructureDto['changes'] = {};
      const note = (k: string, from: string | null, to: string | null) => {
        if (from !== to) changes[k] = { from, to };
      };
      note('principalAmount', loan.principalAmount.toFixed(2), principal.toFixed(2));
      note('emiAmount', loan.emiAmount.toFixed(2), emi.toFixed(2));
      note('interestRateMonthly', loan.interestRateMonthly.toFixed(2), rate.toFixed(2));
      note('firstDueDate', loan.firstDueDate ? toYmd(loan.firstDueDate) : null, firstDue);
      note('responsibleMasterMemberId', loan.responsibleMasterId, masterId);
      if (Object.keys(changes).length === 0) throw new AppError('no_changes', 'These are already the loan terms');

      const updated = await tx.loan.update({
        where: { id },
        data: {
          principalAmount: principal,
          emiAmount: emi,
          interestRateMonthly: rate,
          firstDueDate: firstDue ? toDate(firstDue) : null,
          responsibleMasterId: masterId,
          totalInstallments: installmentsFor(principal, emi),
        },
        include: loanInclude,
      });
      await tx.loanRestructure.create({
        data: { societyId: actor.societyId, loanId: id, reason: input.reason, changes: changes as Prisma.InputJsonValue, changedBy: actor.id },
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'loan.restructure', recordType: 'loan', recordId: id, before: toDto(loan), after: { ...toDto(updated), reason: input.reason, changes }, ip: client.ip },
        tx,
      );
    });
    return this.get(actor, id);
  }
}
