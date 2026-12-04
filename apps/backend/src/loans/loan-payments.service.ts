import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import type {
  ApproveLoanPaymentInput,
  CurrentUser,
  LoanBatchResultDto,
  LoanPaymentDto,
  LoanPaymentListQuery,
  LoanPaymentQuoteDto,
  Paginated,
  QuoteLoanPaymentInput,
  ForeclosureQuoteDto,
  ForecloseLoanInput,
  SubmitLoanBatchInput,
  SubmitLoanPaymentInput,
} from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { CollectionSettingsService } from '../collections/collection-settings.service';
import { addMonths, dayOfMonth, toDate, toYmd, todayIst } from '../common/dates';
import { claimVisibility } from '../common/claims';
import { AppError } from '../common/errors';
import { LedgerService } from '../ledger/ledger.service';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReceiptsService } from '../receipts/receipts.service';
import { LoanDuesService, loanPenalty } from './loan-dues.service';
import { LoanSettingsService } from './loan-settings.service';
import { LoansService } from './loans.service';

const include = {
  loan: {
    include: {
      beneficiary: { select: { id: true, name: true, memberCode: true } },
      master: { select: { id: true, name: true, memberCode: true } },
    },
  },
  due: { select: { dueMonth: true } },
} satisfies Prisma.LoanPaymentInclude;

type Row = Prisma.LoanPaymentGetPayload<{ include: typeof include }>;
type Client = { ip?: string | null };
const OPEN = ['PENDING_APPROVAL', 'CONFIRMED'] as const;
const notFound = () => new AppError('not_found', 'Payment not found', HttpStatus.NOT_FOUND);
const isAdmin = (u: CurrentUser) => u.roles.includes('ADMIN');

/**
 * Monthly loan payments (D-069..D-075). Same workflow as contributions: a member or master submits a claim, only the Admin
 * approves (or records a payment, confirmed at once). The server fixes interest and penalty; the payer chooses only how
 * much principal (at least the minimum). Confirming posts EMI_RECEIPT (principal + interest) and PENALTY ledger entries,
 * reduces the loan's outstanding principal and closes the loan at zero. Lock order everywhere: loan, then due, then payment.
 */
@Injectable()
export class LoanPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly uploads: UploadsService,
    private readonly collectionSettings: CollectionSettingsService,
    private readonly settings: LoanSettingsService,
    private readonly loans: LoansService,
    private readonly dues: LoanDuesService,
    private readonly receipts: ReceiptsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- reads

  private toDto(actor: CurrentUser, p: Row): LoanPaymentDto {
    return {
      id: p.id,
      loanId: p.loanId,
      loanNumber: p.loan.loanNumber,
      beneficiary: p.loan.beneficiary,
      responsibleMaster: p.loan.master,
      dueMonth: toYmd(p.due.dueMonth),
      principalAmount: p.principalAmount.toFixed(2),
      interestAmount: p.interestAmount.toFixed(2),
      penaltyComputed: p.penaltyComputed.toFixed(2),
      penaltyAmount: p.penaltyAmount.toFixed(2),
      penaltyAdjusted: !p.penaltyAmount.equals(p.penaltyComputed),
      penaltyReason: p.penaltyReason,
      totalAmount: p.principalAmount.plus(p.interestAmount).plus(p.penaltyAmount).toFixed(2),
      paymentDate: toYmd(p.paymentDate),
      paymentMode: p.paymentMode,
      transactionReference: p.transactionReference,
      hasProof: !!p.proofKey,
      status: p.status,
      recordedByAdmin: p.recordedByAdmin,
      batchId: p.batchId,
      reviewedAt: p.reviewedAt ? p.reviewedAt.toISOString() : null,
      rejectionReason: p.rejectionReason,
      reversalReason: p.reversalReason,
      createdAt: p.createdAt.toISOString(),
      submittedByMe: p.submittedBy === actor.id,
      foreclosure: p.foreclosure,
    };
  }

  async list(user: CurrentUser, query: LoanPaymentListQuery): Promise<Paginated<LoanPaymentDto>> {
    const where: Prisma.LoanPaymentWhereInput = {
      societyId: user.societyId,
      loan: this.loans.viewScope(user),
      AND: [claimVisibility(user, 'loan')],
      status: query.status,
      loanId: query.loanId,
      batchId: query.batchId,
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.loanPayment.count({ where }),
      this.prisma.loanPayment.findMany({ where, include, orderBy: [{ createdAt: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    return { data: rows.map((r) => this.toDto(user, r)), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  private async findVisible(user: CurrentUser, id: string): Promise<Row> {
    const p = await this.prisma.loanPayment.findFirst({ where: { id, societyId: user.societyId, loan: this.loans.viewScope(user), AND: [claimVisibility(user, 'loan')] }, include });
    if (!p) throw notFound();
    return p;
  }

  async get(user: CurrentUser, id: string): Promise<LoanPaymentDto> {
    return this.toDto(user, await this.findVisible(user, id));
  }

  async proof(user: CurrentUser, id: string): Promise<{ data: Buffer; mime: string }> {
    const p = await this.findVisible(user, id); // screenshots are visible to every member (D-089)
    const full = await this.prisma.loanPayment.findUniqueOrThrow({ where: { id: p.id }, select: { proofKey: true } });
    if (!full.proofKey) throw new AppError('not_found', 'No screenshot was attached', HttpStatus.NOT_FOUND);
    return this.uploads.readProof(full.proofKey);
  }

  // ---------------------------------------------------------------- helpers

  /** Dues the caller may pay: the Admin any; others only those of loans they can see (own, responsible for, their members'). */
  private async visibleDues(actor: CurrentUser, ids: string[]) {
    const dues = await this.prisma.loanDue.findMany({ where: { id: { in: ids }, societyId: actor.societyId }, include: { loan: true } });
    if (dues.length !== new Set(ids).size) throw new AppError('not_found', 'Due not found', HttpStatus.NOT_FOUND);
    if (!isAdmin(actor)) {
      const loanIds = [...new Set(dues.map((d) => d.loanId))];
      const ok = await this.prisma.loan.count({ where: { AND: [this.loans.scope(actor), { id: { in: loanIds } }] } });
      if (ok !== loanIds.length) throw new AppError('not_found', 'Due not found', HttpStatus.NOT_FOUND);
    }
    return dues;
  }

  private async checkCommon(actor: CurrentUser, mode: string, paymentDate: string, proofKey?: string) {
    const allowed = await this.collectionSettings.acceptedModes(actor.societyId);
    if (allowed && !allowed.includes(mode)) throw new AppError('mode_not_accepted', 'This payment mode is not accepted');
    if (paymentDate > todayIst()) throw new AppError('future_date', 'The payment date cannot be in the future');
    if (proofKey) await this.uploads.assertOwnedProof(actor.societyId, actor.id, proofKey);
  }

  private async lockPayable(tx: Prisma.TransactionClient, loanIds: string[], dueIds: string[]) {
    await tx.$queryRaw`SELECT id FROM loans WHERE id = ANY(${[...loanIds].sort()}::uuid[]) ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM loan_dues WHERE id = ANY(${[...dueIds].sort()}::uuid[]) ORDER BY id FOR UPDATE`;
  }

  /** Fresh (locked) due, after checking it can be paid now: loan running, due unpaid, no open claim, earlier months paid. */
  private async assertDuePayable(tx: Prisma.TransactionClient, dueId: string) {
    const due = await tx.loanDue.findUniqueOrThrow({ where: { id: dueId }, include: { loan: true } });
    if (due.loan.status !== 'DISBURSED') throw new AppError('loan_not_active', 'This loan is not running', HttpStatus.CONFLICT);
    if (due.status === 'PAID') throw new AppError('already_paid', 'This month is already paid', HttpStatus.CONFLICT);
    if (due.status === 'CANCELLED') throw new AppError('due_cancelled', 'This due is no longer payable', HttpStatus.CONFLICT);
    const open = await tx.loanPayment.findFirst({ where: { dueId, status: { in: [...OPEN] } } });
    if (open) throw new AppError('claim_pending', 'A payment for this month is already waiting for approval', HttpStatus.CONFLICT);
    const earlier = await tx.loanDue.count({ where: { loanId: due.loanId, status: 'PENDING', dueMonth: { lt: due.dueMonth } } });
    if (earlier > 0) throw new AppError('earlier_due_unpaid', 'Pay the earlier months of this loan first', HttpStatus.UNPROCESSABLE_ENTITY);
    return due;
  }

  private principalFor(due: { principalDue: Prisma.Decimal; loan: { outstandingPrincipal: Prisma.Decimal } }, requested?: string) {
    const principal = requested ? new Prisma.Decimal(requested) : due.principalDue;
    if (principal.lt(due.principalDue)) {
      throw new AppError('principal_below_minimum', `At least ₹${due.principalDue.toFixed(2)} of principal must be paid this month`, HttpStatus.UNPROCESSABLE_ENTITY, [
        { field: 'principalAmount', issue: `Minimum ₹${due.principalDue.toFixed(2)}` },
      ]);
    }
    if (principal.gt(due.loan.outstandingPrincipal)) {
      throw new AppError('principal_above_outstanding', `Only ₹${due.loan.outstandingPrincipal.toFixed(2)} of principal is still owed`, HttpStatus.UNPROCESSABLE_ENTITY, [
        { field: 'principalAmount', issue: `Maximum ₹${due.loan.outstandingPrincipal.toFixed(2)}` },
      ]);
    }
    return principal;
  }

  /** The calculated penalty, or (Admin only) a changed amount that needs a reason (D-056 mechanics). */
  private chooseCharged(admin: boolean, computed: Prisma.Decimal, requested?: string, reason?: string) {
    if (requested === undefined) return { amount: computed, reason: null as string | null, adjusted: false };
    if (!admin) throw new AppError('penalty_adjust_forbidden', 'Only the admin can change the penalty', HttpStatus.FORBIDDEN);
    const amount = new Prisma.Decimal(requested);
    if (amount.equals(computed)) return { amount: computed, reason: null as string | null, adjusted: false };
    if (!reason || reason.trim().length < 3) {
      throw new AppError('penalty_reason_required', 'Give a reason for changing the penalty', HttpStatus.UNPROCESSABLE_ENTITY);
    }
    return { amount, reason: reason.trim(), adjusted: true };
  }

  // ---------------------------------------------------------------- quote / submit

  async quote(actor: CurrentUser, input: QuoteLoanPaymentInput): Promise<LoanPaymentQuoteDto> {
    if (input.paymentDate > todayIst()) throw new AppError('future_date', 'The payment date cannot be in the future');
    const [due] = await this.visibleDues(actor, [input.dueId]);
    if (due.status !== 'PENDING') throw new AppError('already_paid', 'This due is not payable', HttpStatus.CONFLICT);
    const principal = this.principalFor(due, input.principalAmount);
    const perDay = await this.settings.penaltyPerAccountPerDay(actor.societyId);
    const pen = loanPenalty(due.dueDate, input.paymentDate, perDay, due.accountCount);
    const after = due.loan.outstandingPrincipal.minus(principal);
    return {
      dueId: due.id,
      loanNumber: due.loan.loanNumber,
      paymentDate: input.paymentDate,
      interest: due.interestDue.toFixed(2),
      principal: principal.toFixed(2),
      minimumPrincipal: due.principalDue.toFixed(2),
      daysLate: pen.days,
      accountCount: due.accountCount,
      penaltyPerAccountPerDay: perDay.toFixed(2),
      penalty: pen.amount.toFixed(2),
      total: due.interestDue.plus(principal).plus(pen.amount).toFixed(2),
      principalAfter: after.toFixed(2),
      closesLoan: after.isZero(),
    };
  }

  async submit(actor: CurrentUser, input: SubmitLoanPaymentInput, client: Client): Promise<LoanPaymentDto> {
    const admin = isAdmin(actor);
    const [seen] = await this.visibleDues(actor, [input.dueId]);
    await this.checkCommon(actor, input.paymentMode, input.paymentDate, input.proofKey);
    const perDay = await this.settings.penaltyPerAccountPerDay(actor.societyId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockPayable(tx, [seen.loanId], [seen.id]);
        const due = await this.assertDuePayable(tx, seen.id);
        const principal = this.principalFor(due, input.principalAmount);
        const computed = loanPenalty(due.dueDate, input.paymentDate, perDay, due.accountCount).amount;
        const charged = this.chooseCharged(admin, computed, input.penaltyAmount, input.penaltyReason);
        const created = await tx.loanPayment.create({
          data: {
            societyId: actor.societyId,
            loanId: due.loanId,
            dueId: due.id,
            memberId: due.loan.beneficiaryMemberId,
            responsibleMasterId: due.loan.responsibleMasterId,
            principalAmount: principal,
            interestAmount: due.interestDue, // never taken from the client
            paymentDate: toDate(input.paymentDate),
            paymentMode: input.paymentMode,
            transactionReference: input.transactionReference || null,
            proofKey: input.proofKey ?? null,
            status: 'PENDING_APPROVAL',
            submittedBy: actor.id,
            recordedByAdmin: admin,
            penaltyComputed: computed,
            penaltyAmount: charged.amount,
            penaltyReason: charged.reason,
            penaltyAdjustedBy: charged.adjusted ? actor.id : null,
          },
          include,
        });
        await this.audit.record(
          { societyId: actor.societyId, actorUserId: actor.id, action: admin ? 'loan_payment.record' : 'loan_payment.submit', recordType: 'loan_payment', recordId: created.id, after: this.toDto(actor, created), ip: client.ip },
          tx,
        );
        return this.toDto(actor, admin ? await this.confirm(tx, actor, created.id, 'loan_payment.confirm', client) : created);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('claim_pending', 'A payment for this month is already waiting for approval', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  /** One claim for several loans' dues (minimum principal each, one due per loan). All-or-nothing. */
  async submitBatch(actor: CurrentUser, input: SubmitLoanBatchInput, client: Client): Promise<LoanBatchResultDto> {
    const admin = isAdmin(actor);
    const seen = await this.visibleDues(actor, input.dueIds);
    if (new Set(seen.map((d) => d.loanId)).size !== seen.length) {
      throw new AppError('same_loan_twice', 'Choose only one month per loan in a batch');
    }
    await this.checkCommon(actor, input.paymentMode, input.paymentDate, input.proofKey);
    const perDay = await this.settings.penaltyPerAccountPerDay(actor.societyId);
    const batchId = randomUUID();

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockPayable(tx, seen.map((d) => d.loanId), seen.map((d) => d.id));
        let total = new Prisma.Decimal(0);
        let totalPenalty = new Prisma.Decimal(0);
        const ids: string[] = [];
        for (const s of seen) {
          const due = await this.assertDuePayable(tx, s.id);
          const pen = loanPenalty(due.dueDate, input.paymentDate, perDay, due.accountCount).amount;
          const row = await tx.loanPayment.create({
            data: {
              societyId: actor.societyId,
              loanId: due.loanId,
              dueId: due.id,
              memberId: due.loan.beneficiaryMemberId,
              responsibleMasterId: due.loan.responsibleMasterId,
              principalAmount: due.principalDue,
              interestAmount: due.interestDue,
              paymentDate: toDate(input.paymentDate),
              paymentMode: input.paymentMode,
              transactionReference: input.transactionReference || null,
              proofKey: input.proofKey ?? null,
              status: 'PENDING_APPROVAL',
              submittedBy: actor.id,
              recordedByAdmin: admin,
              batchId,
              penaltyComputed: pen,
              penaltyAmount: pen,
            },
            include,
          });
          total = total.plus(due.principalDue).plus(due.interestDue).plus(pen);
          totalPenalty = totalPenalty.plus(pen);
          await this.audit.record(
            { societyId: actor.societyId, actorUserId: actor.id, action: admin ? 'loan_payment.record' : 'loan_payment.submit', recordType: 'loan_payment', recordId: row.id, after: { ...this.toDto(actor, row), batchSize: seen.length }, ip: client.ip },
            tx,
          );
          ids.push(row.id);
        }
        const rows: Row[] = [];
        for (const id of ids) {
          rows.push(admin ? await this.confirm(tx, actor, id, 'loan_payment.confirm', client) : await tx.loanPayment.findUniqueOrThrow({ where: { id }, include }));
        }
        return { batchId, count: rows.length, totalAmount: total.toFixed(2), totalPenalty: totalPenalty.toFixed(2), payments: rows.map((r) => this.toDto(actor, r)) };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('claim_pending', 'A payment for one of these months is already waiting for approval', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  // ---------------------------------------------------------------- review

  private async lockPending(tx: Prisma.TransactionClient, actor: CurrentUser, id: string) {
    const p0 = await tx.loanPayment.findFirst({ where: { id, societyId: actor.societyId } });
    if (!p0) throw notFound();
    await tx.$queryRaw`SELECT id FROM loans WHERE id = ${p0.loanId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM loan_dues WHERE id = ${p0.dueId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM loan_payments WHERE id = ${id}::uuid FOR UPDATE`;
    const p = await tx.loanPayment.findUniqueOrThrow({ where: { id } });
    if (p.status !== 'PENDING_APPROVAL') throw new AppError('not_pending', 'This payment is not waiting for approval', HttpStatus.CONFLICT);
    return p;
  }

  async approve(actor: CurrentUser, id: string, input: ApproveLoanPaymentInput, client: Client): Promise<LoanPaymentDto> {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.lockPending(tx, actor, id);
      if (input.penaltyAmount !== undefined) {
        const charged = this.chooseCharged(true, p.penaltyComputed, input.penaltyAmount, input.penaltyReason);
        if (!charged.amount.equals(p.penaltyAmount) || charged.reason !== p.penaltyReason) {
          await tx.loanPayment.update({ where: { id }, data: { penaltyAmount: charged.amount, penaltyReason: charged.reason, penaltyAdjustedBy: charged.adjusted ? actor.id : null } });
          if (charged.adjusted) {
            await this.audit.record(
              { societyId: actor.societyId, actorUserId: actor.id, action: 'loan_payment.penalty_adjust', recordType: 'loan_payment', recordId: id, before: { penaltyComputed: p.penaltyComputed.toFixed(2), penaltyAmount: p.penaltyAmount.toFixed(2) }, after: { penaltyAmount: charged.amount.toFixed(2), reason: charged.reason }, ip: client.ip },
              tx,
            );
          }
        }
      }
      return this.toDto(actor, await this.confirm(tx, actor, id, 'loan_payment.approve', client));
    });
  }

  async approveBatch(actor: CurrentUser, batchId: string, client: Client): Promise<LoanBatchResultDto> {
    return this.prisma.$transaction(async (tx) => {
      const all = await tx.loanPayment.findMany({ where: { batchId, societyId: actor.societyId }, orderBy: { id: 'asc' } });
      if (all.length === 0) throw notFound();
      await tx.$queryRaw`SELECT id FROM loans WHERE id = ANY(${[...new Set(all.map((p) => p.loanId))].sort()}::uuid[]) ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM loan_payments WHERE batch_id = ${batchId}::uuid ORDER BY id FOR UPDATE`;
      const pending = await tx.loanPayment.findMany({ where: { batchId, societyId: actor.societyId, status: 'PENDING_APPROVAL' }, orderBy: { id: 'asc' } });
      if (pending.length === 0) throw new AppError('not_pending', 'No payment in this batch is waiting for approval', HttpStatus.CONFLICT);
      const rows: Row[] = [];
      let total = new Prisma.Decimal(0);
      let totalPenalty = new Prisma.Decimal(0);
      for (const p of pending) {
        rows.push(await this.confirm(tx, actor, p.id, 'loan_payment.approve', client));
        total = total.plus(p.principalAmount).plus(p.interestAmount).plus(p.penaltyAmount);
        totalPenalty = totalPenalty.plus(p.penaltyAmount);
      }
      return { batchId, count: rows.length, totalAmount: total.toFixed(2), totalPenalty: totalPenalty.toFixed(2), payments: rows.map((r) => this.toDto(actor, r)) };
    });
  }

  async reject(actor: CurrentUser, id: string, reason: string, client: Client): Promise<LoanPaymentDto> {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.lockPending(tx, actor, id);
      const updated = await tx.loanPayment.update({ where: { id }, data: { status: 'REJECTED', reviewedBy: actor.id, reviewedAt: new Date(), rejectionReason: reason }, include });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'loan_payment.reject', recordType: 'loan_payment', recordId: id, before: { status: p.status }, after: { status: 'REJECTED', reason }, ip: client.ip },
        tx,
      );
      const rejection = { type: 'LOAN_PAYMENT_REJECTED', title: 'Loan payment not accepted', message: `The loan payment for ${updated.loan.loanNumber} was not accepted: ${reason}`, relatedType: 'loan_payment', relatedId: id, dedupeKey: `loan-payment-rejected:${id}` };
      await this.notifications.toMembers(tx, actor.societyId, [p.memberId, p.responsibleMasterId], rejection);
      await this.notifications.toUsers(tx, actor.societyId, [p.submittedBy], rejection);
      return this.toDto(actor, updated);
    });
  }

  /** The submitter withdraws their own claim before it is reviewed. */
  async cancel(actor: CurrentUser, id: string, client: Client): Promise<LoanPaymentDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM loan_payments WHERE id = ${id}::uuid FOR UPDATE`;
      const p = await tx.loanPayment.findFirst({ where: { id, societyId: actor.societyId } });
      if (!p || p.submittedBy !== actor.id) throw notFound();
      if (p.status !== 'PENDING_APPROVAL') throw new AppError('not_pending', 'Only a payment waiting for approval can be cancelled', HttpStatus.CONFLICT);
      const updated = await tx.loanPayment.update({ where: { id }, data: { status: 'CANCELLED' }, include });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'loan_payment.cancel', recordType: 'loan_payment', recordId: id, before: { status: p.status }, after: { status: 'CANCELLED' }, ip: client.ip },
        tx,
      );
      return this.toDto(actor, updated);
    });
  }

  /**
   * PENDING_APPROVAL -> CONFIRMED in the caller's transaction (loan, due and payment already locked): ledger entries, the due
   * marked paid, the loan's principal reduced, the loan closed when nothing is owed, later dues recalculated, audit.
   */
  private async confirm(tx: Prisma.TransactionClient, actor: CurrentUser, id: string, action: string, client: Client, at: Date = new Date()): Promise<Row> {
    const p = await tx.loanPayment.findUniqueOrThrow({ where: { id } });
    const due = await tx.loanDue.findUniqueOrThrow({ where: { id: p.dueId } });
    const loan = await tx.loan.findUniqueOrThrow({ where: { id: p.loanId }, include: { beneficiary: { select: { memberCode: true } } } });
    if (due.status !== 'PENDING') throw new AppError('already_paid', 'This month is already paid', HttpStatus.CONFLICT);
    if (loan.status !== 'DISBURSED') throw new AppError('loan_not_active', 'This loan is not running', HttpStatus.CONFLICT);
    if (p.principalAmount.gt(loan.outstandingPrincipal)) {
      throw new AppError('principal_above_outstanding', `Only ₹${loan.outstandingPrincipal.toFixed(2)} of principal is still owed`, HttpStatus.CONFLICT);
    }
    const month = toYmd(due.dueMonth).slice(0, 7);
    const entry = await this.ledger.post(
      {
        societyId: actor.societyId,
        type: 'EMI_RECEIPT',
        direction: 'IN',
        amount: p.principalAmount.plus(p.interestAmount).toFixed(2),
        principalAmount: p.principalAmount.toFixed(2),
        interestAmount: p.interestAmount.toFixed(2),
        transactionDate: toYmd(p.paymentDate),
        referenceType: 'loan_payment',
        referenceId: p.id,
        description: `${p.foreclosure ? 'Loan foreclosure' : 'Loan'} ${loan.loanNumber} ${month} - ${loan.beneficiary.memberCode}`,
        createdBy: actor.id,
      },
      tx,
    );
    let penaltyEntryId: string | null = null;
    if (p.penaltyAmount.gt(0)) {
      penaltyEntryId = (
        await this.ledger.post(
          {
            societyId: actor.societyId,
            type: 'PENALTY',
            direction: 'IN',
            amount: p.penaltyAmount.toFixed(2),
            transactionDate: toYmd(p.paymentDate),
            referenceType: 'loan_payment',
            referenceId: p.id,
            description: `Loan late penalty ${loan.loanNumber} ${month}`,
            createdBy: actor.id,
          },
          tx,
        )
      ).id;
    }
    // Confirmed first: the recalculation of later dues counts confirmed payments (D-078).
    const updated = await tx.loanPayment.update({
      where: { id },
      data: { status: 'CONFIRMED', reviewedBy: actor.id, reviewedAt: at, ledgerTransactionId: entry.id, penaltyLedgerTransactionId: penaltyEntryId },
      include,
    });
    await tx.loanDue.update({
      where: { id: due.id },
      data: { status: 'PAID', principalPaid: p.principalAmount, interestPaid: p.interestAmount, penaltyPaid: p.penaltyAmount, paidAt: at },
    });
    const remaining = loan.outstandingPrincipal.minus(p.principalAmount);
    await tx.loan.update({
      where: { id: loan.id },
      data: remaining.isZero() ? { outstandingPrincipal: 0, status: 'CLOSED', closedAt: at } : { outstandingPrincipal: remaining },
    });
    if (remaining.isZero()) {
      await tx.loanDue.updateMany({ where: { loanId: loan.id, status: 'PENDING' }, data: { status: 'CANCELLED', cancelledByPayment: p.id } });
    } else {
      await this.dues.recalcPending(tx, loan.id);
    }
    await this.audit.record(
      {
        societyId: actor.societyId,
        actorUserId: actor.id,
        action,
        recordType: 'loan_payment',
        recordId: id,
        before: { status: 'PENDING_APPROVAL' },
        after: {
          status: 'CONFIRMED',
          ledgerTransactionId: entry.id,
          principal: p.principalAmount.toFixed(2),
          interest: p.interestAmount.toFixed(2),
          penaltyComputed: p.penaltyComputed.toFixed(2),
          penaltyCharged: p.penaltyAmount.toFixed(2),
          principalAfter: remaining.toFixed(2),
          loanClosed: remaining.isZero(),
        },
        ip: client.ip,
      },
      tx,
    );
    const member = await tx.member.findUniqueOrThrow({ where: { id: loan.beneficiaryMemberId }, select: { id: true, name: true, memberCode: true, masterMemberId: true } });
    const receipt = await this.receipts.issue(tx, actor, {
      kind: 'LOAN_PAYMENT',
      paymentId: id,
      member: { id: member.id, name: member.name, memberCode: member.memberCode },
      title: `Loan ${loan.loanNumber} · ${month}${p.foreclosure ? ' (closed early)' : ''}`,
      lines: [
        { label: 'Principal', amount: p.principalAmount.toFixed(2) },
        { label: 'Interest', amount: p.interestAmount.toFixed(2) },
        ...(p.penaltyAmount.gt(0) ? [{ label: 'Late penalty', amount: p.penaltyAmount.toFixed(2) }] : []),
      ],
      paymentDate: toYmd(p.paymentDate),
      paymentMode: p.paymentMode,
      transactionReference: p.transactionReference,
    });
    const people = [member.id, member.masterMemberId, loan.responsibleMasterId];
    await this.notifications.toMembers(tx, actor.societyId, people, {
      type: 'LOAN_PAYMENT_CONFIRMED',
      title: 'Loan payment received',
      message: `${member.name}: Rs ${p.principalAmount.plus(p.interestAmount).plus(p.penaltyAmount).toFixed(2)} received for loan ${loan.loanNumber} (${month}). Receipt ${receipt.receiptNumber}.`,
      relatedType: 'receipt',
      relatedId: receipt.id,
      dedupeKey: `loan-payment-confirmed:${id}`,
    });
    if (remaining.isZero()) {
      await this.notifications.toMembers(tx, actor.societyId, people, {
        type: 'LOAN_CLOSED',
        title: 'Loan fully repaid',
        message: `Loan ${loan.loanNumber} of ${member.name} is fully repaid and closed.`,
        relatedType: 'loan',
        relatedId: loan.id,
        dedupeKey: `loan-closed:${loan.id}:${id}`,
      });
    }
    return updated;
  }

  // ---------------------------------------------------------------- foreclosure (D-077)

  /**
   * What closing the loan on `paymentDate` costs, and the dues it settles (loan already locked). Every unpaid month up to
   * and including the one whose due date is on or after the payment date is settled: earlier months with their penalty,
   * and the month in progress with its full interest. The last month takes all the principal still owed.
   */
  private async foreclosurePlan(tx: Prisma.TransactionClient, societyId: string, loanId: string, paymentDate: string) {
    const loan = await tx.loan.findUniqueOrThrow({ where: { id: loanId }, include: { beneficiary: { select: { memberCode: true } } } });
    if (loan.status !== 'DISBURSED' || !loan.firstDueDate) throw new AppError('loan_not_active', 'Only a running loan can be foreclosed', HttpStatus.CONFLICT);
    const waiting = await tx.loanPayment.count({ where: { loanId, status: 'PENDING_APPROVAL' } });
    if (waiting > 0) throw new AppError('claim_pending', 'Approve or reject the payment that is waiting first', HttpStatus.CONFLICT);
    const startDate = toYmd(loan.disbursementDate ?? loan.loanDate);
    const lastPaid = await tx.loanPayment.findFirst({ where: { loanId, status: 'CONFIRMED' }, orderBy: { paymentDate: 'desc' }, select: { paymentDate: true } });
    const earliest = lastPaid && toYmd(lastPaid.paymentDate) > startDate ? toYmd(lastPaid.paymentDate) : startDate;
    if (paymentDate < earliest) throw new AppError('date_too_early', `The date cannot be before ${earliest}`, HttpStatus.UNPROCESSABLE_ENTITY);

    const dueDay = await this.settings.dueDay(societyId, tx);
    const firstMonth = `${toYmd(loan.firstDueDate).slice(0, 7)}-01`;
    let through = firstMonth;
    for (let m = firstMonth; ; m = addMonths(m, 1)) {
      through = m;
      const dueDate = m === firstMonth ? toYmd(loan.firstDueDate) : dayOfMonth(m, dueDay);
      if (dueDate >= paymentDate) break;
    }
    await this.dues.ensure(loanId, tx, through);
    await this.dues.recalcPending(tx, loanId);
    const covered = await tx.loanDue.findMany({ where: { loanId, status: 'PENDING', dueMonth: { lte: toDate(through) } }, orderBy: { dueMonth: 'asc' } });
    const perDay = await this.settings.penaltyPerAccountPerDay(societyId);
    let remaining = loan.outstandingPrincipal;
    const items: { due: (typeof covered)[number]; principal: Prisma.Decimal; penalty: Prisma.Decimal; days: number }[] = [];
    for (const [i, due] of covered.entries()) {
      const last = i === covered.length - 1;
      const principal = last ? remaining : Prisma.Decimal.min(due.principalDue, remaining);
      const pen = loanPenalty(due.dueDate, paymentDate, perDay, due.accountCount);
      items.push({ due, principal, penalty: pen.amount, days: pen.days });
      remaining = remaining.minus(principal);
      if (remaining.isZero()) break;
    }
    return { loan, items };
  }

  private async lockLoan(tx: Prisma.TransactionClient, societyId: string, loanId: string) {
    const found = await tx.loan.findFirst({ where: { id: loanId, societyId }, select: { id: true } });
    if (!found) throw new AppError('not_found', 'Loan not found', HttpStatus.NOT_FOUND);
    await tx.$queryRaw`SELECT id FROM loans WHERE id = ${loanId}::uuid FOR UPDATE`;
  }

  async foreclosureQuote(actor: CurrentUser, loanId: string, paymentDate: string): Promise<ForeclosureQuoteDto> {
    if (paymentDate > todayIst()) throw new AppError('future_date', 'The payment date cannot be in the future');
    class Rollback extends Error {
      constructor(readonly quote: ForeclosureQuoteDto) {
        super('rollback');
      }
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockLoan(tx, actor.societyId, loanId);
        const { loan, items } = await this.foreclosurePlan(tx, actor.societyId, loanId, paymentDate);
        const sum = (f: (i: (typeof items)[number]) => Prisma.Decimal) => items.reduce((a, i) => a.plus(f(i)), new Prisma.Decimal(0));
        const principal = sum((i) => i.principal);
        const interest = sum((i) => i.due.interestDue);
        const penalty = sum((i) => i.penalty);
        throw new Rollback({
          loanNumber: loan.loanNumber,
          paymentDate,
          outstandingPrincipal: principal.toFixed(2),
          interest: interest.toFixed(2),
          penalty: penalty.toFixed(2),
          total: principal.plus(interest).plus(penalty).toFixed(2),
          months: items.map((i) => ({ dueMonth: toYmd(i.due.dueMonth), interest: i.due.interestDue.toFixed(2), principal: i.principal.toFixed(2), penalty: i.penalty.toFixed(2), daysLate: i.days })),
        });
      });
    } catch (e) {
      if (e instanceof Rollback) return e.quote;
      throw e;
    }
    throw new Error('unreachable');
  }

  /** Admin only: receive the whole settlement in cash and close the loan. One confirmed payment per settled month. */
  async foreclose(actor: CurrentUser, loanId: string, input: ForecloseLoanInput, client: Client): Promise<{ loanId: string; totalAmount: string; payments: LoanPaymentDto[] }> {
    await this.checkCommon(actor, input.paymentMode, input.paymentDate, input.proofKey);
    const batchId = randomUUID();
    const base = Date.now();
    return this.prisma.$transaction(async (tx) => {
      await this.lockLoan(tx, actor.societyId, loanId);
      const { loan, items } = await this.foreclosurePlan(tx, actor.societyId, loanId, input.paymentDate);
      const computedTotal = items.reduce((a, i) => a.plus(i.penalty), new Prisma.Decimal(0));
      let penaltyLeft = computedTotal;
      let adjusted = false;
      if (input.penaltyAmount !== undefined) {
        const wanted = new Prisma.Decimal(input.penaltyAmount);
        if (wanted.gt(computedTotal)) throw new AppError('penalty_above_calculated', `The penalty can only be reduced; calculated ₹${computedTotal.toFixed(2)}`, HttpStatus.UNPROCESSABLE_ENTITY);
        if (!wanted.equals(computedTotal)) {
          if (!input.penaltyReason) throw new AppError('penalty_reason_required', 'Give a reason for reducing the penalty', HttpStatus.UNPROCESSABLE_ENTITY);
          penaltyLeft = wanted;
          adjusted = true;
        }
      }
      let total = new Prisma.Decimal(0);
      const rows: Row[] = [];
      for (const [i, it] of items.entries()) {
        // A reduced penalty is applied to the oldest months first.
        const charged = adjusted ? Prisma.Decimal.min(it.penalty, penaltyLeft) : it.penalty;
        penaltyLeft = penaltyLeft.minus(charged);
        await tx.$queryRaw`SELECT id FROM loan_dues WHERE id = ${it.due.id}::uuid FOR UPDATE`;
        const created = await tx.loanPayment.create({
          data: {
            societyId: actor.societyId,
            loanId,
            dueId: it.due.id,
            memberId: loan.beneficiaryMemberId,
            responsibleMasterId: loan.responsibleMasterId,
            principalAmount: it.principal,
            interestAmount: it.due.interestDue,
            paymentDate: toDate(input.paymentDate),
            paymentMode: input.paymentMode,
            transactionReference: input.transactionReference || null,
            proofKey: input.proofKey ?? null,
            status: 'PENDING_APPROVAL',
            submittedBy: actor.id,
            recordedByAdmin: true,
            batchId,
            foreclosure: true,
            penaltyComputed: it.penalty,
            penaltyAmount: charged,
            penaltyReason: adjusted && !charged.equals(it.penalty) ? input.penaltyReason : null,
            penaltyAdjustedBy: adjusted && !charged.equals(it.penalty) ? actor.id : null,
          },
          include,
        });
        total = total.plus(it.principal).plus(it.due.interestDue).plus(charged);
        // Distinct, increasing confirmation times keep "only the latest payment can be reversed" exact within this batch.
        rows.push(await this.confirm(tx, actor, created.id, 'loan_payment.foreclose', client, new Date(base + i)));
      }
      const closed = await tx.loan.findUniqueOrThrow({ where: { id: loanId } });
      if (closed.status !== 'CLOSED') throw new AppError('invalid_state', 'The loan could not be closed', HttpStatus.CONFLICT);
      await tx.loan.update({ where: { id: loanId }, data: { foreclosedAt: closed.closedAt, foreclosedBy: actor.id, foreclosureReason: input.description } });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'loan.foreclose', recordType: 'loan', recordId: loanId, before: { status: 'DISBURSED', outstandingPrincipal: loan.outstandingPrincipal.toFixed(2) }, after: { status: 'CLOSED', description: input.description, total: total.toFixed(2), months: items.length, penaltyComputed: computedTotal.toFixed(2), penaltyCharged: adjusted ? new Prisma.Decimal(input.penaltyAmount!).toFixed(2) : computedTotal.toFixed(2), penaltyReason: adjusted ? input.penaltyReason : null }, ip: client.ip },
        tx,
      );
      return { loanId, totalAmount: total.toFixed(2), payments: rows.map((r) => this.toDto(actor, r)) };
    });
  }

  // ---------------------------------------------------------------- reverse

  /**
   * Correction of a confirmed payment: ledger REVERSAL entries (never a delete), principal restored, the due payable again,
   * a closed loan running again. Only the loan's latest confirmed payment can be reversed, so the months stay in order.
   */
  async reverse(actor: CurrentUser, id: string, reason: string, client: Client): Promise<LoanPaymentDto> {
    return this.prisma.$transaction(async (tx) => {
      const p0 = await tx.loanPayment.findFirst({ where: { id, societyId: actor.societyId } });
      if (!p0) throw notFound();
      await tx.$queryRaw`SELECT id FROM loans WHERE id = ${p0.loanId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM loan_dues WHERE id = ${p0.dueId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM loan_payments WHERE id = ${id}::uuid FOR UPDATE`;
      const p = await tx.loanPayment.findUniqueOrThrow({ where: { id } });
      if (p.status !== 'CONFIRMED' || !p.ledgerTransactionId) throw new AppError('not_confirmed', 'Only a confirmed payment can be reversed', HttpStatus.CONFLICT);
      const later = await tx.loanPayment.count({ where: { loanId: p.loanId, status: 'CONFIRMED', id: { not: p.id }, reviewedAt: { gt: p.reviewedAt! } } });
      if (later > 0) throw new AppError('not_latest_payment', 'Reverse the later payments of this loan first', HttpStatus.UNPROCESSABLE_ENTITY);
      const loan = await tx.loan.findUniqueOrThrow({ where: { id: p.loanId } });

      const date = todayIst();
      await this.ledger.reverse({ societyId: actor.societyId, transactionId: p.ledgerTransactionId, reason, createdBy: actor.id, date }, tx);
      if (p.penaltyLedgerTransactionId) {
        await this.ledger.reverse({ societyId: actor.societyId, transactionId: p.penaltyLedgerTransactionId, reason, createdBy: actor.id, date }, tx);
      }
      await tx.loanDue.update({ where: { id: p.dueId }, data: { status: 'PENDING', principalPaid: 0, interestPaid: 0, penaltyPaid: 0, paidAt: null } });
      await tx.loan.update({
        where: { id: loan.id },
        data: { outstandingPrincipal: loan.outstandingPrincipal.plus(p.principalAmount), ...(loan.status === 'CLOSED' ? { status: 'DISBURSED', closedAt: null } : {}), ...(p.foreclosure ? { foreclosedAt: null, foreclosedBy: null, foreclosureReason: null } : {}) },
      });
      await tx.loanDue.updateMany({ where: { loanId: loan.id, cancelledByPayment: p.id }, data: { status: 'PENDING', cancelledByPayment: null } });
      await this.dues.recalcPending(tx, loan.id);
      const updated = await tx.loanPayment.update({ where: { id }, data: { status: 'REVERSED', reversalReason: reason }, include });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'loan_payment.reverse', recordType: 'loan_payment', recordId: id, before: { status: 'CONFIRMED' }, after: { status: 'REVERSED', reason, reopenedLoan: loan.status === 'CLOSED' }, ip: client.ip },
        tx,
      );
      const voided = await this.receipts.voidFor(tx, 'LOAN_PAYMENT', id, reason);
      await this.notifications.toMembers(tx, actor.societyId, [p.memberId, p.responsibleMasterId], {
        type: 'LOAN_PAYMENT_REVERSED',
        title: 'Loan payment reversed',
        message: `A payment on loan ${updated.loan.loanNumber} was reversed${voided ? ` (receipt ${voided.receiptNumber} is void)` : ''}: ${reason}`,
        relatedType: voided ? 'receipt' : 'loan_payment',
        relatedId: voided?.id ?? id,
        dedupeKey: `loan-payment-reversed:${id}`,
      });
      return this.toDto(actor, updated);
    });
  }
}
