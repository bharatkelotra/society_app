import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser, OpeningBalanceDto, SetOpeningBalanceInput } from '@society/shared';
import { AuditService } from '../audit/audit.service';
import { toYmd, todayIst } from '../common/dates';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { LedgerService } from './ledger.service';

/**
 * The society's starting cash (D-064). It is a normal OPENING_BALANCE ledger entry, so the ledger stays append-only:
 * changing it reverses the old entry and posts a new one, both kept forever and both audited with the reason.
 */
@Injectable()
export class OpeningBalanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async get(societyId: string): Promise<OpeningBalanceDto> {
    const rows = await this.prisma.financialTransaction.findMany({
      where: { societyId, transactionType: 'OPENING_BALANCE' },
      orderBy: { createdAt: 'desc' },
    });
    const active = rows.find((r) => r.status === 'POSTED');
    return {
      amount: active ? active.amount.toFixed(2) : null,
      asOfDate: active ? toYmd(active.transactionDate) : null,
      setAt: active ? active.createdAt.toISOString() : null,
      cashBalance: (await this.ledger.cashBalance(societyId)).toFixed(2),
      history: rows.map((r) => ({
        amount: r.amount.toFixed(2),
        asOfDate: toYmd(r.transactionDate),
        setAt: r.createdAt.toISOString(),
        status: r.status === 'POSTED' ? ('ACTIVE' as const) : ('REVERSED' as const),
      })),
    };
  }

  async set(actor: CurrentUser, input: SetOpeningBalanceInput, client: { ip?: string | null }): Promise<OpeningBalanceDto> {
    const amount = new Prisma.Decimal(input.amount);
    const asOf = input.asOfDate ?? todayIst();
    const reason = input.reason?.trim() ?? '';

    await this.prisma.$transaction(async (tx) => {
      // Same lock as every cash spend, so the balance cannot go negative while we correct it.
      await this.ledger.lockCash(tx, actor.societyId);
      const current = await tx.financialTransaction.findFirst({
        where: { societyId: actor.societyId, transactionType: 'OPENING_BALANCE', status: 'POSTED' },
      });
      if (!current && amount.isZero()) throw new AppError('nothing_to_change', 'No opening balance has been set yet');
      if (current && current.amount.equals(amount) && toYmd(current.transactionDate) === asOf) {
        throw new AppError('no_change', 'This is already the opening balance');
      }
      if (current && reason.length < 3) {
        throw new AppError('reason_required', 'Give a reason for changing the opening balance', HttpStatus.BAD_REQUEST, [
          { field: 'reason', issue: 'Required when replacing an earlier opening balance' },
        ]);
      }

      if (current) {
        await this.ledger.reverse({ societyId: actor.societyId, transactionId: current.id, reason, createdBy: actor.id, date: todayIst() }, tx);
      }
      let created: { id: string } | null = null;
      if (amount.gt(0)) {
        created = await this.ledger.post(
          {
            societyId: actor.societyId,
            type: 'OPENING_BALANCE',
            direction: 'IN',
            amount: amount.toFixed(2),
            transactionDate: asOf,
            description: current ? `Opening balance corrected: ${reason}` : 'Opening balance',
            createdBy: actor.id,
          },
          tx,
        );
      }
      if ((await this.ledger.cashBalance(actor.societyId, tx)).lt(0)) {
        throw new AppError('insufficient_cash', 'The society has already spent more than this opening balance, so it cannot be lowered that far');
      }
      await this.audit.record(
        {
          societyId: actor.societyId,
          actorUserId: actor.id,
          action: current ? 'opening_balance.change' : 'opening_balance.set',
          recordType: 'opening_balance',
          recordId: created?.id ?? current?.id,
          before: current ? { amount: current.amount.toFixed(2), asOfDate: toYmd(current.transactionDate) } : undefined,
          after: { amount: amount.toFixed(2), asOfDate: asOf, reason: reason || undefined },
          ip: client.ip,
        },
        tx,
      );
    });
    return this.get(actor.societyId);
  }
}
