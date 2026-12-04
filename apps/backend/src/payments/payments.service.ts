import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  ApprovePaymentInput,
  BatchPaymentResultDto,
  CurrentUser,
  Paginated,
  PaymentDto,
  PaymentListQuery,
  PaymentQuoteDto,
  QuotePaymentInput,
  SubmitBatchPaymentInput,
  SubmitPaymentInput,
} from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { CollectionSettingsService, computePenalty } from '../collections/collection-settings.service';
import { toDate, toYmd, todayIst } from '../common/dates';
import { claimVisibility } from '../common/claims';
import { AppError } from '../common/errors';
import { LedgerService } from '../ledger/ledger.service';
import { MembersService } from '../members/members.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReceiptsService } from '../receipts/receipts.service';
import { PrismaService } from '../prisma/prisma.service';
import { UploadsService } from '../uploads/uploads.service';

const paymentInclude = {
  member: { select: { id: true, name: true, memberCode: true } },
  collection: { select: { id: true, collectionMonth: true, expectedAmount: true } },
} satisfies Prisma.PaymentInclude;

type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

const baseDto = (p: PaymentRow): Omit<PaymentDto, 'enteredBy' | 'submittedByMe'> => ({
  id: p.id,
  member: p.member,
  collection: p.collection
    ? { id: p.collection.id, collectionMonth: toYmd(p.collection.collectionMonth), expectedAmount: p.collection.expectedAmount.toFixed(2) }
    : null,
  amount: p.amount.toFixed(2),
  penaltyComputed: p.penaltyComputed.toFixed(2),
  penaltyAmount: p.penaltyAmount.toFixed(2),
  penaltyAdjusted: !p.penaltyAmount.equals(p.penaltyComputed),
  penaltyReason: p.penaltyReason,
  totalAmount: p.amount.plus(p.penaltyAmount).toFixed(2),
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
});

type Client = { ip?: string | null };
const notFound = () => new AppError('not_found', 'Payment not found', HttpStatus.NOT_FOUND);
const isAdmin = (u: CurrentUser) => u.roles.includes('ADMIN');

/**
 * Collection payments (D-045/D-046/D-047). A member submits a claim for ONE due month (the server fixes the amount
 * to the month's expected amount); an Admin approves/rejects it, or records a payment on a member's behalf which is
 * confirmed at once. Only confirmed payments post to the ledger. Every change is audited in the same transaction.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly members: MembersService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly uploads: UploadsService,
    private readonly settings: CollectionSettingsService,
    private readonly receipts: ReceiptsService,
    private readonly notifications: NotificationsService,
  ) {}

  async submit(actor: CurrentUser, input: SubmitPaymentInput, client: Client): Promise<PaymentDto> {
    const admin = isAdmin(actor);

    const collection = await this.prisma.monthlyCollection.findFirst({
      where: { id: input.collectionId, societyId: actor.societyId },
      include: { member: true },
    });
    // Members submit for themselves, the Admin for anyone. A Master pays for their members through submitBatch.
    // Anything else looks like "not found" (no existence leak).
    const isOwn = !!collection && !!actor.memberId && collection.memberId === actor.memberId;
    if (!collection || (!admin && !isOwn)) {
      throw new AppError('not_found', 'Due not found', HttpStatus.NOT_FOUND);
    }
    if (collection.member.status !== 'ACTIVE') throw new AppError('member_inactive', 'This member is inactive');

    const allowed = await this.settings.acceptedModes(actor.societyId);
    if (allowed && !allowed.includes(input.paymentMode)) {
      throw new AppError('mode_not_accepted', 'This payment mode is not accepted');
    }
    if (input.paymentDate > todayIst()) throw new AppError('future_date', 'The payment date cannot be in the future');
    if (input.proofKey) await this.uploads.assertOwnedProof(actor.societyId, actor.id, input.proofKey);

    // Late penalty (D-056): calculated from the payment date; only the Admin may charge a different amount.
    const perDay = await this.settings.penaltyPerDay(actor.societyId);
    const computed = computePenalty(collection.dueDate, input.paymentDate, perDay).amount;
    const charged = this.chooseCharged(admin, computed, input.penaltyAmount, input.penaltyReason);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialize concurrent claims/approvals for the same month.
        await tx.$queryRaw`SELECT id FROM monthly_collections WHERE id = ${collection.id}::uuid FOR UPDATE`;
        const fresh = await tx.monthlyCollection.findUniqueOrThrow({ where: { id: collection.id } });
        if (fresh.status === 'PAID') throw new AppError('already_paid', 'This month is already paid', HttpStatus.CONFLICT);
        const open = await tx.payment.findFirst({ where: { collectionId: fresh.id, status: { in: ['PENDING_APPROVAL', 'CONFIRMED'] } } });
        if (open) throw new AppError('claim_pending', 'A payment for this month is already waiting for approval', HttpStatus.CONFLICT);

        const created = await tx.payment.create({
          data: {
            societyId: actor.societyId,
            memberId: collection.memberId,
            collectionId: fresh.id,
            amount: fresh.expectedAmount, // never taken from the client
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
          include: paymentInclude,
        });
        await this.audit.record(
          { societyId: actor.societyId, actorUserId: actor.id, action: admin ? 'payment.record' : 'payment.submit', recordType: 'payment', recordId: created.id, after: baseDto(created), ip: client.ip },
          tx,
        );
        if (!admin) return this.dto(actor, created);
        return this.dto(actor, await this.confirm(tx, actor, created.id, 'payment.confirm', client));
      });
    } catch (e) {
      // The partial unique index is the last line of defence against two open payments for one month.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('claim_pending', 'A payment for this month is already waiting for approval', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  /**
   * One request, many dues (D-053). A Master may include the dues of members assigned to them (and their own); the Admin any.
   * All-or-nothing: if one due is not allowed or is already paid/pending nothing is created. A Master's payments wait for
   * Admin approval; an Admin's are confirmed at once.
   */
  async submitBatch(actor: CurrentUser, input: SubmitBatchPaymentInput, client: Client): Promise<BatchPaymentResultDto> {
    const admin = isAdmin(actor);
    const collections = await this.prisma.monthlyCollection.findMany({
      where: { id: { in: input.collectionIds }, societyId: actor.societyId },
      include: { member: true },
    });
    const allowed = (c: (typeof collections)[number]) =>
      admin || (!!actor.memberId && (c.memberId === actor.memberId || c.member.masterMemberId === actor.memberId));
    if (collections.length !== input.collectionIds.length || !collections.every(allowed)) {
      throw new AppError('not_found', 'One or more dues were not found', HttpStatus.NOT_FOUND);
    }
    const inactive = collections.filter((c) => c.member.status !== 'ACTIVE');
    if (inactive.length) {
      throw new AppError(
        'member_inactive',
        'Some members are inactive',
        HttpStatus.UNPROCESSABLE_ENTITY,
        inactive.map((c) => ({ field: c.member.name, issue: 'inactive' })),
      );
    }

    const modes = await this.settings.acceptedModes(actor.societyId);
    if (modes && !modes.includes(input.paymentMode)) throw new AppError('mode_not_accepted', 'This payment mode is not accepted');
    if (input.paymentDate > todayIst()) throw new AppError('future_date', 'The payment date cannot be in the future');
    if (input.proofKey) await this.uploads.assertOwnedProof(actor.societyId, actor.id, input.proofKey);

    const perDay = await this.settings.penaltyPerDay(actor.societyId);
    const batchId = randomUUID();
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Lock every due in a fixed order so two overlapping batches cannot deadlock.
        const ids = [...input.collectionIds].sort();
        await tx.$queryRaw`SELECT id FROM monthly_collections WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
        const fresh = await tx.monthlyCollection.findMany({
          where: { id: { in: ids } },
          include: {
            member: { select: { name: true } },
            payments: { where: { status: { in: ['PENDING_APPROVAL', 'CONFIRMED'] } }, select: { id: true } },
          },
        });
        const paid = fresh.filter((c) => c.status === 'PAID');
        if (paid.length) {
          throw new AppError(
            'already_paid',
            'Some of these months are already paid',
            HttpStatus.CONFLICT,
            paid.map((c) => ({ field: c.member.name, issue: 'already paid' })),
          );
        }
        const open = fresh.filter((c) => c.payments.length > 0);
        if (open.length) {
          throw new AppError(
            'claim_pending',
            'Some of these months already have a payment waiting for approval',
            HttpStatus.CONFLICT,
            open.map((c) => ({ field: c.member.name, issue: 'already submitted' })),
          );
        }

        const created: string[] = [];
        let total = new Prisma.Decimal(0);
        let totalPenalty = new Prisma.Decimal(0);
        for (const c of fresh) {
          const pen = computePenalty(c.dueDate, input.paymentDate, perDay).amount;
          const row = await tx.payment.create({
            data: {
              societyId: actor.societyId,
              memberId: c.memberId,
              collectionId: c.id,
              amount: c.expectedAmount, // never taken from the client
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
            include: paymentInclude,
          });
          total = total.plus(c.expectedAmount).plus(pen);
          totalPenalty = totalPenalty.plus(pen);
          await this.audit.record(
            {
              societyId: actor.societyId,
              actorUserId: actor.id,
              action: admin ? 'payment.record' : 'payment.submit',
              recordType: 'payment',
              recordId: row.id,
              after: { ...baseDto(row), batchSize: fresh.length },
              ip: client.ip,
            },
            tx,
          );
          created.push(row.id);
        }
        const rows: PaymentRow[] = [];
        for (const id of created) {
          rows.push(
            admin
              ? await this.confirm(tx, actor, id, 'payment.confirm', client)
              : await tx.payment.findUniqueOrThrow({ where: { id }, include: paymentInclude }),
          );
        }
        return { batchId, count: rows.length, totalAmount: total.toFixed(2), totalPenalty: totalPenalty.toFixed(2), payments: await this.dtos(actor, rows) };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('claim_pending', 'A payment for one of these months is already waiting for approval', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

/**
   * Approve one payment. The Admin may change the late penalty while approving (D-056): e.g. charge 0 for a member who paid on
   * time but forgot to report. A reason is required whenever the charged penalty differs from the calculated one; the
   * calculated value, the charged value, who changed it and why are kept and audited.
   */
  async approve(actor: CurrentUser, id: string, input: ApprovePaymentInput, client: Client): Promise<PaymentDto> {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.lockPending(tx, actor, id);
      if (input.penaltyAmount !== undefined) {
        const charged = this.chooseCharged(true, p.penaltyComputed, input.penaltyAmount, input.penaltyReason);
        if (!charged.amount.equals(p.penaltyAmount) || charged.reason !== p.penaltyReason) {
          await tx.payment.update({
            where: { id },
            data: { penaltyAmount: charged.amount, penaltyReason: charged.reason, penaltyAdjustedBy: charged.adjusted ? actor.id : null },
          });
          if (charged.adjusted) {
            await this.audit.record(
              {
                societyId: actor.societyId,
                actorUserId: actor.id,
                action: 'payment.penalty_adjust',
                recordType: 'payment',
                recordId: id,
                before: { penaltyComputed: p.penaltyComputed.toFixed(2), penaltyAmount: p.penaltyAmount.toFixed(2) },
                after: { penaltyAmount: charged.amount.toFixed(2), reason: charged.reason },
                ip: client.ip,
              },
              tx,
            );
          }
        }
      }
      return this.dto(actor, await this.confirm(tx, actor, p.id, 'payment.approve', client));
    });
  }

  /** What paying these dues on a date costs: contribution + late penalty. Read-only; same visibility rules as claiming. */
  async quote(actor: CurrentUser, input: QuotePaymentInput): Promise<PaymentQuoteDto> {
    if (input.paymentDate > todayIst()) throw new AppError('future_date', 'The payment date cannot be in the future');
    const cols = await this.prisma.monthlyCollection.findMany({
      where: { id: { in: input.collectionIds }, societyId: actor.societyId },
      include: { member: { select: { id: true, name: true, memberCode: true, masterMemberId: true } } },
      orderBy: [{ member: { memberCode: 'asc' } }],
    });
    const allowed = (c: (typeof cols)[number]) =>
      isAdmin(actor) || (!!actor.memberId && (c.memberId === actor.memberId || (actor.roles.includes('MASTER_MEMBER') && c.member.masterMemberId === actor.memberId)));
    if (cols.length !== new Set(input.collectionIds).size || !cols.every(allowed)) {
      throw new AppError('not_found', 'One or more dues were not found', HttpStatus.NOT_FOUND);
    }
    const perDay = await this.settings.penaltyPerDay(actor.societyId);
    let contribution = new Prisma.Decimal(0);
    let penalty = new Prisma.Decimal(0);
    const items = cols.map((c) => {
      const pen = computePenalty(c.dueDate, input.paymentDate, perDay);
      contribution = contribution.plus(c.expectedAmount);
      penalty = penalty.plus(pen.amount);
      return {
        collectionId: c.id,
        member: { id: c.member.id, name: c.member.name, memberCode: c.member.memberCode },
        collectionMonth: toYmd(c.collectionMonth),
        dueDate: toYmd(c.dueDate),
        contribution: c.expectedAmount.toFixed(2),
        daysLate: pen.days,
        penalty: pen.amount.toFixed(2),
        total: c.expectedAmount.plus(pen.amount).toFixed(2),
        status: c.status,
      };
    });
    return {
      paymentDate: input.paymentDate,
      penaltyPerDay: perDay.toFixed(2),
      items,
      totalContribution: contribution.toFixed(2),
      totalPenalty: penalty.toFixed(2),
      total: contribution.plus(penalty).toFixed(2),
    };
  }

  /** Decides the penalty to charge: the calculated one, or (Admin only) a changed amount that needs a reason. */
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

  /**
   * Approve every payment of a batch that is still waiting (Admin only). All-or-nothing: if any one cannot be confirmed
   * the whole call fails and nothing changes. Payments of the batch that were already reviewed (e.g. one rejected on its
   * own) are left as they are.
   */
  async approveBatch(actor: CurrentUser, batchId: string, client: Client): Promise<BatchPaymentResultDto> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the batch's payments in a fixed order so two reviewers cannot approve the same payments twice.
      await tx.$queryRaw`SELECT id FROM payments WHERE batch_id = ${batchId}::uuid AND society_id = ${actor.societyId}::uuid ORDER BY id FOR UPDATE`;
      const all = await tx.payment.findMany({ where: { batchId, societyId: actor.societyId }, orderBy: { id: 'asc' } });
      if (all.length === 0) throw notFound();
      const pending = all.filter((p) => p.status === 'PENDING_APPROVAL');
      if (pending.length === 0) {
        throw new AppError('not_pending', 'No payment in this batch is waiting for approval', HttpStatus.CONFLICT);
      }
      const rows: PaymentRow[] = [];
      let total = new Prisma.Decimal(0);
      let totalPenalty = new Prisma.Decimal(0);
      for (const p of pending) {
        rows.push(await this.confirm(tx, actor, p.id, 'payment.approve', client));
        total = total.plus(p.amount).plus(p.penaltyAmount);
        totalPenalty = totalPenalty.plus(p.penaltyAmount);
      }
      return { batchId, count: rows.length, totalAmount: total.toFixed(2), totalPenalty: totalPenalty.toFixed(2), payments: await this.dtos(actor, rows) };
    });
  }

  async reject(actor: CurrentUser, id: string, reason: string, client: Client): Promise<PaymentDto> {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.lockPending(tx, actor, id);
      const updated = await tx.payment.update({
        where: { id },
        data: { status: 'REJECTED', reviewedBy: actor.id, reviewedAt: new Date(), rejectionReason: reason },
        include: paymentInclude,
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'payment.reject', recordType: 'payment', recordId: id, before: { status: p.status }, after: { status: 'REJECTED', reason }, ip: client.ip },
        tx,
      );
      const owner = await tx.member.findUnique({ where: { id: p.memberId }, select: { name: true, masterMemberId: true } });
      const rejection = { type: 'PAYMENT_REJECTED', title: 'Payment not accepted', message: `The contribution payment of ${owner?.name ?? 'the member'} was not accepted: ${reason}`, relatedType: 'payment', relatedId: id, dedupeKey: `payment-rejected:${id}` };
      await this.notifications.toMembers(tx, actor.societyId, [p.memberId, owner?.masterMemberId], rejection);
      await this.notifications.toUsers(tx, actor.societyId, [p.submittedBy], rejection);
      return this.dto(actor, updated);
    });
  }

  /** The submitter withdraws their own claim before it is reviewed. */
  async cancel(actor: CurrentUser, id: string, client: Client): Promise<PaymentDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
      const p = await tx.payment.findFirst({ where: { id, societyId: actor.societyId } });
      if (!p || p.submittedBy !== actor.id) throw notFound();
      if (p.status !== 'PENDING_APPROVAL') throw new AppError('not_pending', 'Only a payment waiting for approval can be cancelled', HttpStatus.CONFLICT);
      const updated = await tx.payment.update({ where: { id }, data: { status: 'CANCELLED' }, include: paymentInclude });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'payment.cancel', recordType: 'payment', recordId: id, before: { status: p.status }, after: { status: 'CANCELLED' }, ip: client.ip },
        tx,
      );
      return this.dto(actor, updated);
    });
  }

  /** Correction of a confirmed payment: ledger REVERSAL (never a delete), the month becomes payable again. */
  async reverse(actor: CurrentUser, id: string, reason: string, client: Client): Promise<PaymentDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
      const p = await tx.payment.findFirst({ where: { id, societyId: actor.societyId } });
      if (!p) throw notFound();
      if (p.status !== 'CONFIRMED' || !p.ledgerTransactionId) {
        throw new AppError('not_confirmed', 'Only a confirmed payment can be reversed', HttpStatus.CONFLICT);
      }
      await tx.$queryRaw`SELECT id FROM monthly_collections WHERE id = ${p.collectionId}::uuid FOR UPDATE`;
      await this.ledger.reverse(
        { societyId: actor.societyId, transactionId: p.ledgerTransactionId, reason, createdBy: actor.id, date: todayIst() },
        tx,
      );
      if (p.penaltyLedgerTransactionId) {
        await this.ledger.reverse(
          { societyId: actor.societyId, transactionId: p.penaltyLedgerTransactionId, reason, createdBy: actor.id, date: todayIst() },
          tx,
        );
      }
      await tx.monthlyCollection.update({ where: { id: p.collectionId! }, data: { status: 'PENDING', paidAmount: 0, penaltyPaid: 0, paidAt: null } });
      const updated = await tx.payment.update({
        where: { id },
        data: { status: 'REVERSED', reversalReason: reason },
        include: paymentInclude,
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'payment.reverse', recordType: 'payment', recordId: id, before: { status: 'CONFIRMED' }, after: { status: 'REVERSED', reason }, ip: client.ip },
        tx,
      );
      const voided = await this.receipts.voidFor(tx, 'CONTRIBUTION', id, reason);
      const owner = await tx.member.findUnique({ where: { id: p.memberId }, select: { name: true, masterMemberId: true } });
      await this.notifications.toMembers(tx, actor.societyId, [p.memberId, owner?.masterMemberId], {
        type: 'PAYMENT_REVERSED',
        title: 'Payment reversed',
        message: `${owner?.name ?? 'A'} contribution payment was reversed${voided ? ` (receipt ${voided.receiptNumber} is void)` : ''}: ${reason}`,
        relatedType: voided ? 'receipt' : 'payment',
        relatedId: voided?.id ?? id,
        dedupeKey: `payment-reversed:${id}`,
      });
      return this.dto(actor, updated);
    });
  }

  async list(user: CurrentUser, query: PaymentListQuery): Promise<Paginated<PaymentDto>> {
    const where: Prisma.PaymentWhereInput = {
      societyId: user.societyId,
      member: this.members.scopeWhere(user),
      status: query.status,
      memberId: query.memberId,
      batchId: query.batchId,
      AND: [claimVisibility(user, 'payment')],
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        include: paymentInclude,
        orderBy: [{ createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { data: await this.dtos(user, rows), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  async get(user: CurrentUser, id: string): Promise<PaymentDto> {
    return this.dto(user, await this.findVisible(user, id));
  }

  async proof(user: CurrentUser, id: string): Promise<{ data: Buffer; mime: string }> {
    const p = await this.findVisible(user, id); // screenshots are visible to every member (D-089)
    const full = await this.prisma.payment.findUniqueOrThrow({ where: { id: p.id }, select: { proofKey: true } });
    if (!full.proofKey) throw new AppError('not_found', 'No screenshot was attached', HttpStatus.NOT_FOUND);
    return this.uploads.readProof(full.proofKey);
  }

  // ---------- helpers ----------

  private async dto(actor: CurrentUser, row: PaymentRow): Promise<PaymentDto> {
    return (await this.dtos(actor, [row]))[0];
  }

  /** Adds who entered the payment and whether the signed-in user is the submitter. */
  private async dtos(actor: CurrentUser, rows: PaymentRow[]): Promise<PaymentDto[]> {
    const ids = [...new Set(rows.map((r) => r.submittedBy))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, memberId: true } }) : [];
    const memberOf = new Map(users.map((u) => [u.id, u.memberId]));
    return rows.map((r) => ({
      ...baseDto(r),
      enteredBy: r.recordedByAdmin ? 'ADMIN' : memberOf.get(r.submittedBy) === r.memberId ? 'MEMBER' : 'MASTER',
      submittedByMe: r.submittedBy === actor.id,
    }));
  }

  private async findVisible(user: CurrentUser, id: string): Promise<PaymentRow> {
    const p = await this.prisma.payment.findFirst({
      where: { id, societyId: user.societyId, member: this.members.scopeWhere(user), AND: [claimVisibility(user, 'payment')] },
      include: paymentInclude,
    });
    if (!p) throw notFound();
    return p;
  }

  private async lockPending(tx: Prisma.TransactionClient, actor: CurrentUser, id: string) {
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
    const p = await tx.payment.findFirst({ where: { id, societyId: actor.societyId } });
    if (!p) throw notFound();
    if (p.status !== 'PENDING_APPROVAL') {
      throw new AppError('not_pending', 'This payment is not waiting for approval', HttpStatus.CONFLICT);
    }
    return p;
  }

  /** PENDING_APPROVAL -> CONFIRMED: ledger entry, month marked paid, audit, all in the caller's transaction. */
  private async confirm(tx: Prisma.TransactionClient, actor: CurrentUser, id: string, action: string, client: Client): Promise<PaymentRow> {
    const p = await tx.payment.findUniqueOrThrow({ where: { id }, include: { collection: { include: { member: true } } } });
    if (!p.collection) throw new AppError('invalid_state', 'Payment has no due month', HttpStatus.CONFLICT);
    await tx.$queryRaw`SELECT id FROM monthly_collections WHERE id = ${p.collection.id}::uuid FOR UPDATE`;
    const col = await tx.monthlyCollection.findUniqueOrThrow({ where: { id: p.collection.id } });
    if (col.status === 'PAID') throw new AppError('already_paid', 'This month is already paid', HttpStatus.CONFLICT);

    const entry = await this.ledger.post(
      {
        societyId: actor.societyId,
        type: 'COLLECTION',
        direction: 'IN',
        amount: p.amount.toFixed(2),
        transactionDate: toYmd(p.paymentDate),
        referenceType: 'payment',
        referenceId: p.id,
        description: `Contribution ${toYmd(col.collectionMonth).slice(0, 7)} - ${p.collection.member.memberCode}`,
        createdBy: actor.id,
      },
      tx,
    );
    let penaltyEntryId: string | null = null;
    if (p.penaltyAmount.gt(0)) {
      const pe = await this.ledger.post(
        {
          societyId: actor.societyId,
          type: 'PENALTY',
          direction: 'IN',
          amount: p.penaltyAmount.toFixed(2),
          transactionDate: toYmd(p.paymentDate),
          referenceType: 'payment',
          referenceId: p.id,
          description: `Late penalty ${toYmd(col.collectionMonth).slice(0, 7)} - ${p.collection.member.memberCode}`,
          createdBy: actor.id,
        },
        tx,
      );
      penaltyEntryId = pe.id;
    }
    await tx.monthlyCollection.update({
      where: { id: col.id },
      data: { status: 'PAID', paidAmount: col.expectedAmount, penaltyPaid: p.penaltyAmount, paidAt: new Date() },
    });
    const updated = await tx.payment.update({
      where: { id },
      data: { status: 'CONFIRMED', reviewedBy: actor.id, reviewedAt: new Date(), ledgerTransactionId: entry.id, penaltyLedgerTransactionId: penaltyEntryId },
      include: paymentInclude,
    });
    await this.audit.record(
      { societyId: actor.societyId, actorUserId: actor.id, action, recordType: 'payment', recordId: id, before: { status: 'PENDING_APPROVAL' }, after: { status: 'CONFIRMED', ledgerTransactionId: entry.id, contribution: p.amount.toFixed(2), penaltyComputed: p.penaltyComputed.toFixed(2), penaltyCharged: p.penaltyAmount.toFixed(2) }, ip: client.ip },
      tx,
    );
    // The receipt is made in this same transaction (D-091), and the people concerned are told (D-093).
    const month = toYmd(col.collectionMonth).slice(0, 7);
    const member = p.collection.member;
    const receipt = await this.receipts.issue(tx, actor, {
      kind: 'CONTRIBUTION',
      paymentId: id,
      member: { id: member.id, name: member.name, memberCode: member.memberCode },
      title: `Monthly contribution ${month}`,
      lines: [
        { label: `Contribution ${month}`, amount: p.amount.toFixed(2) },
        ...(p.penaltyAmount.gt(0) ? [{ label: 'Late penalty', amount: p.penaltyAmount.toFixed(2) }] : []),
      ],
      paymentDate: toYmd(p.paymentDate),
      paymentMode: p.paymentMode,
      transactionReference: p.transactionReference,
    });
    await this.notifications.toMembers(tx, actor.societyId, [member.id, member.masterMemberId], {
      type: 'PAYMENT_CONFIRMED',
      title: 'Payment received',
      message: `${member.name}: Rs ${p.amount.plus(p.penaltyAmount).toFixed(2)} received for contribution ${month}. Receipt ${receipt.receiptNumber}.`,
      relatedType: 'receipt',
      relatedId: receipt.id,
      dedupeKey: `payment-confirmed:${id}`,
    });
    return updated;
  }
}
