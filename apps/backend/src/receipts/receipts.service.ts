import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, ReceiptKind } from '@prisma/client';
import type { CurrentUser, Paginated, ReceiptDto, ReceiptLineDto, ReceiptListQuery } from '@society/shared';
import { toDate, toYmd, todayIst } from '../common/dates';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

export interface IssueReceiptInput {
  kind: ReceiptKind;
  paymentId: string;
  member: { id: string; name: string; memberCode: string };
  title: string;
  lines: ReceiptLineDto[];
  paymentDate: string;
  paymentMode: string;
  transactionReference?: string | null;
}

const toDto = (r: Prisma.ReceiptGetPayload<object>, societyName = ''): ReceiptDto => ({
  id: r.id,
  receiptNumber: r.receiptNumber,
  societyName,
  kind: r.kind,
  paymentId: r.paymentId,
  member: { id: r.memberId, name: r.memberName, memberCode: r.memberCode },
  title: r.title,
  lines: r.lines as unknown as ReceiptLineDto[],
  totalAmount: r.totalAmount.toFixed(2),
  paymentDate: toYmd(r.paymentDate),
  paymentMode: r.paymentMode,
  transactionReference: r.transactionReference,
  receivedBy: r.receivedBy,
  status: r.status,
  voidReason: r.voidReason,
  createdAt: r.createdAt.toISOString(),
});

/**
 * Receipts (D-091): one per confirmed payment, created inside the confirming transaction so a payment can never be confirmed
 * without one. Numbers are sequential per society and year from a row-locked counter. A reversal voids the receipt.
 */
@Injectable()
export class ReceiptsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Who is shown as having received the money: the signed-in user's member name, or their mobile number. */
  private async receivedBy(tx: Prisma.TransactionClient, actor: CurrentUser): Promise<string> {
    const u = await tx.user.findUnique({ where: { id: actor.id }, select: { mobileNumber: true, member: { select: { name: true } } } });
    return u?.member?.name ?? (actor.roles.includes('ADMIN') ? `Admin (${u?.mobileNumber ?? actor.mobile})` : (u?.mobileNumber ?? actor.mobile));
  }

  async issue(tx: Prisma.TransactionClient, actor: CurrentUser, input: IssueReceiptInput): Promise<ReceiptDto> {
    const year = Number(todayIst().slice(0, 4));
    // Atomic increment: concurrent confirmations queue on the counter row, so numbers never repeat or skip.
    const rows = await tx.$queryRaw<{ last_no: number }[]>`
      INSERT INTO receipt_counters (society_id, year, last_no) VALUES (${actor.societyId}::uuid, ${year}, 1)
      ON CONFLICT (society_id, year) DO UPDATE SET last_no = receipt_counters.last_no + 1
      RETURNING last_no`;
    const number = `R-${year}-${String(rows[0].last_no).padStart(6, '0')}`;
    const total = input.lines.reduce((a, l) => a.plus(l.amount), new Prisma.Decimal(0));
    const row = await tx.receipt.create({
      data: {
        societyId: actor.societyId,
        receiptNumber: number,
        kind: input.kind,
        paymentId: input.paymentId,
        memberId: input.member.id,
        memberName: input.member.name,
        memberCode: input.member.memberCode,
        title: input.title,
        lines: input.lines as unknown as Prisma.InputJsonValue,
        totalAmount: total,
        paymentDate: toDate(input.paymentDate),
        paymentMode: input.paymentMode,
        transactionReference: input.transactionReference || null,
        receivedBy: await this.receivedBy(tx, actor),
      },
    });
    return toDto(row, await this.societyName(tx, actor.societyId));
  }

  private async societyName(db: Prisma.TransactionClient | PrismaService, societyId: string): Promise<string> {
    return (await db.society.findUnique({ where: { id: societyId }, select: { name: true } }))?.name ?? '';
  }

  /** Marks the payment's receipt VOID (a reversal). Does nothing when the payment has none. */
  async voidFor(tx: Prisma.TransactionClient, kind: ReceiptKind, paymentId: string, reason: string): Promise<ReceiptDto | null> {
    const r = await tx.receipt.findUnique({ where: { kind_paymentId: { kind, paymentId } } });
    const name = r ? await this.societyName(tx, r.societyId) : '';
    if (!r || r.status === 'VOID') return r ? toDto(r, name) : null;
    return toDto(await tx.receipt.update({ where: { id: r.id }, data: { status: 'VOID', voidReason: reason, voidedAt: new Date() } }), name);
  }

  async list(societyId: string, query: ReceiptListQuery): Promise<Paginated<ReceiptDto>> {
    const where: Prisma.ReceiptWhereInput = { societyId, memberId: query.memberId, kind: query.kind, status: query.status, paymentId: query.paymentId };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.receipt.count({ where }),
      this.prisma.receipt.findMany({ where, orderBy: [{ createdAt: 'desc' }, { receiptNumber: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    const name = await this.societyName(this.prisma, societyId);
    return { data: rows.map((r) => toDto(r, name)), meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  async get(societyId: string, id: string): Promise<ReceiptDto> {
    const r = await this.prisma.receipt.findFirst({ where: { id, societyId } });
    if (!r) throw new AppError('not_found', 'Receipt not found', HttpStatus.NOT_FOUND);
    return toDto(r, await this.societyName(this.prisma, societyId));
  }
}
