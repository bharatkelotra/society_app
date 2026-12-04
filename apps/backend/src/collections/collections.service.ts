import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CollectionDto,
  CollectionListDto,
  CollectionListQuery,
  CurrentUser,
} from '@society/shared';
import { AuditService, Db } from '../audit/audit.service';
import { addMonths, currentMonthIst, dayOfMonth, daysBetween, toDate, toYmd, todayIst } from '../common/dates';
import { claimVisibility } from '../common/claims';
import { AppError } from '../common/errors';
import { MembersService } from '../members/members.service';
import { PrismaService } from '../prisma/prisma.service';
import { CollectionSettingsService } from './collection-settings.service';

/** Waiting claims show only to the Admin, the submitter and the member (D-090); everyone sees confirmed payments. */
const collectionIncludeFor = (user: CurrentUser) =>
  ({
    member: { select: { id: true, name: true, memberCode: true, masterMemberId: true } },
    payments: {
      where: { AND: [{ status: { in: ['PENDING_APPROVAL', 'CONFIRMED'] as ('PENDING_APPROVAL' | 'CONFIRMED')[] } }, claimVisibility(user, 'payment')] },
      select: { id: true, status: true },
      take: 1,
    },
  }) satisfies Prisma.MonthlyCollectionInclude;

type CollectionRow = Prisma.MonthlyCollectionGetPayload<{ include: ReturnType<typeof collectionIncludeFor> }>;

/** Who may pay a due: the Admin, the member themself, and the member's current master (reading is open to all, paying is not). */
const mayPay = (user: CurrentUser | undefined, c: CollectionRow) =>
  !!user && (user.roles.includes('ADMIN') || (!!user.memberId && (user.memberId === c.memberId || (user.roles.includes('MASTER_MEMBER') && user.memberId === c.member.masterMemberId))));

export function toCollectionDto(c: CollectionRow, today = todayIst(), perDay: Prisma.Decimal = new Prisma.Decimal(0), user?: CurrentUser): CollectionDto {
  const due = toYmd(c.dueDate);
  const daysLate = c.status === 'PENDING' ? Math.max(0, daysBetween(due, today)) : 0;
  return {
    id: c.id,
    member: { id: c.member.id, name: c.member.name, memberCode: c.member.memberCode },
    canPay: mayPay(user, c),
    collectionMonth: toYmd(c.collectionMonth),
    dueDate: due,
    expectedAmount: c.expectedAmount.toFixed(2),
    paidAmount: c.paidAmount.toFixed(2),
    status: c.status,
    overdue: c.status === 'PENDING' && due < today,
    daysLate,
    penaltyDue: perDay.mul(daysLate).toFixed(2),
    penaltyPaid: c.penaltyPaid.toFixed(2),
    payment: c.payments[0] ? { id: c.payments[0].id, status: c.payments[0].status } : null,
  };
}

@Injectable()
export class CollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly members: MembersService,
    private readonly settings: CollectionSettingsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Creates the due rows of a month for every ACTIVE member who had joined by then (idempotent).
   * Amount = the rate effective for that month; due date = the society due day (D-049).
   * Months after the current month are not generated: full-month payments only, no advance (D-045).
   */
  async ensureMonth(societyId: string, month: string, db: Db = this.prisma): Promise<number> {
    if (month > currentMonthIst()) {
      throw new AppError('month_in_future', 'Dues can only be generated up to the current month');
    }
    const [amount, dueDay] = await Promise.all([this.settings.rateFor(societyId, month, db), this.settings.dueDay(societyId, db)]);
    const nextMonth = toDate(addMonths(month, 1));
    const members = await db.member.findMany({
      where: { societyId, status: 'ACTIVE', joiningDate: { lt: nextMonth } },
      select: { id: true },
    });
    if (members.length === 0) return 0;
    const res = await db.monthlyCollection.createMany({
      data: members.map((m) => ({
        societyId,
        memberId: m.id,
        collectionMonth: toDate(month),
        dueDate: toDate(dayOfMonth(month, dueDay)),
        expectedAmount: amount,
      })),
      skipDuplicates: true,
    });
    return res.count;
  }

  async generate(actor: CurrentUser, month: string, client: { ip?: string | null }): Promise<{ month: string; created: number }> {
    const created = await this.prisma.$transaction(async (tx) => {
      const n = await this.ensureMonth(actor.societyId, month, tx);
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'collections.generate', recordType: 'monthly_collection', recordId: month, after: { month, created: n }, ip: client.ip },
        tx,
      );
      return n;
    });
    return { month, created };
  }

  async list(user: CurrentUser, query: CollectionListQuery): Promise<CollectionListDto> {
    await this.ensureMonth(user.societyId, query.month);

    const where: Prisma.MonthlyCollectionWhereInput = {
      societyId: user.societyId,
      collectionMonth: toDate(query.month),
      member: this.members.scopeWhere(user),
      memberId: query.memberId,
      status: query.status,
    };
    const [total, rows, byStatus] = await this.prisma.$transaction([
      this.prisma.monthlyCollection.count({ where }),
      this.prisma.monthlyCollection.findMany({
        where,
        include: collectionIncludeFor(user),
        orderBy: [{ member: { memberCode: 'asc' } }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.monthlyCollection.groupBy({ by: ['status'], where, orderBy: { status: 'asc' }, _count: { _all: true }, _sum: { expectedAmount: true, paidAmount: true, penaltyPaid: true } }),
    ]);

    let totalExpected = new Prisma.Decimal(0);
    let totalCollected = new Prisma.Decimal(0);
    let totalPenalty = new Prisma.Decimal(0);
    let paidCount = 0;
    let pendingCount = 0;
    for (const g of byStatus) {
      const count = typeof g._count === 'object' ? (g._count?._all ?? 0) : 0;
      totalExpected = totalExpected.plus(g._sum?.expectedAmount ?? 0);
      totalCollected = totalCollected.plus(g._sum?.paidAmount ?? 0);
      totalPenalty = totalPenalty.plus(g._sum?.penaltyPaid ?? 0);
      if (g.status === 'PAID') paidCount += count;
      else pendingCount += count;
    }
    const today = todayIst();
    const perDay = await this.settings.penaltyPerDay(user.societyId);
    return {
      data: rows.map((r) => toCollectionDto(r, today, perDay, user)),
      meta: { page: query.page, pageSize: query.pageSize, total },
      summary: {
        month: query.month,
        totalExpected: totalExpected.toFixed(2),
        totalCollected: totalCollected.toFixed(2),
        totalPenaltyCollected: totalPenalty.toFixed(2),
        paidCount,
        pendingCount,
      },
    };
  }

  /** The member's own dues for their most recent N months (rows are created on demand). */
  async forMember(user: CurrentUser, memberId: string, months: number): Promise<CollectionDto[]> {
    const member = await this.prisma.member.findFirst({ where: { AND: [this.members.scopeWhere(user), { id: memberId }] } });
    if (!member) throw new AppError('not_found', 'Member not found', HttpStatus.NOT_FOUND);

    const current = currentMonthIst();
    const joinMonth = `${toYmd(member.joiningDate).slice(0, 7)}-01`;
    let start = addMonths(current, -(months - 1));
    if (start < joinMonth) start = joinMonth;

    if (member.status === 'ACTIVE') {
      const dueDay = await this.settings.dueDay(user.societyId);
      const data: Prisma.MonthlyCollectionCreateManyInput[] = [];
      for (let m = start; m <= current; m = addMonths(m, 1)) {
        data.push({
          societyId: user.societyId,
          memberId,
          collectionMonth: toDate(m),
          dueDate: toDate(dayOfMonth(m, dueDay)),
          expectedAmount: await this.settings.rateFor(user.societyId, m),
        });
      }
      if (data.length) await this.prisma.monthlyCollection.createMany({ data, skipDuplicates: true });
    }

    const rows = await this.prisma.monthlyCollection.findMany({
      where: { societyId: user.societyId, memberId, collectionMonth: { gte: toDate(start) } },
      include: collectionIncludeFor(user),
      orderBy: { collectionMonth: 'desc' },
    });
    const today = todayIst();
    const perDay = await this.settings.penaltyPerDay(user.societyId);
    return rows.map((r) => toCollectionDto(r, today, perDay, user));
  }
}
