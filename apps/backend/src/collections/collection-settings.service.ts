import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CollectionSettingsDto, CurrentUser, SetContributionRateInput } from '@society/shared';
import { AuditService, Db } from '../audit/audit.service';
import { currentMonthIst, daysBetween, toDate, toYmd } from '../common/dates';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

export const DEFAULT_DUE_DAY = 10; // last date to pay (D-056)
export const DEFAULT_PENALTY_PER_DAY = '10.00';

/**
 * Late-payment penalty (D-056): ₹ per member per day for every day AFTER the last date to pay, up to and including the
 * day the member actually paid. Paid on the last date or earlier = 0; one day late = 1 × rate.
 */
export function computePenalty(dueDate: Date, paymentYmd: string, perDay: Prisma.Decimal): { days: number; amount: Prisma.Decimal } {
  const days = Math.max(0, daysBetween(toYmd(dueDate), paymentYmd));
  return { days, amount: perDay.mul(days) };
}

@Injectable()
export class CollectionSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The contribution amount that applies to a month: the latest rate with effective_from <= month (D-044). */
  async rateFor(societyId: string, month: string, db: Db = this.prisma): Promise<Prisma.Decimal> {
    const rate = await db.contributionRate.findFirst({
      where: { societyId, effectiveFrom: { lte: toDate(month) } },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!rate) throw new AppError('no_contribution_rate', 'No contribution amount is configured for this month', HttpStatus.UNPROCESSABLE_ENTITY);
    return rate.amount;
  }

  async dueDay(societyId: string, db: Db = this.prisma): Promise<number> {
    const row = await db.societySetting.findUnique({ where: { societyId_key: { societyId, key: 'collection_due_day' } } });
    const v = typeof row?.value === 'number' ? row.value : DEFAULT_DUE_DAY;
    return v >= 1 && v <= 28 ? v : DEFAULT_DUE_DAY;
  }

  async penaltyPerDay(societyId: string, db: Db = this.prisma): Promise<Prisma.Decimal> {
    const row = await db.societySetting.findUnique({ where: { societyId_key: { societyId, key: 'penalty_per_day' } } });
    const raw = typeof row?.value === 'string' || typeof row?.value === 'number' ? String(row.value) : DEFAULT_PENALTY_PER_DAY;
    return /^\d+(\.\d{1,2})?$/.test(raw) ? new Prisma.Decimal(raw) : new Prisma.Decimal(DEFAULT_PENALTY_PER_DAY);
  }

  async acceptedModes(societyId: string, db: Db = this.prisma): Promise<string[] | null> {
    const row = await db.societySetting.findUnique({ where: { societyId_key: { societyId, key: 'accepted_payment_modes' } } });
    return Array.isArray(row?.value) ? (row.value as string[]) : null;
  }

  async get(societyId: string): Promise<CollectionSettingsDto> {
    const rates = await this.prisma.contributionRate.findMany({ where: { societyId }, orderBy: { effectiveFrom: 'desc' } });
    const current = await this.rateFor(societyId, currentMonthIst());
    return {
      currentAmount: current.toFixed(2),
      dueDay: await this.dueDay(societyId),
      penaltyPerDay: (await this.penaltyPerDay(societyId)).toFixed(2),
      rates: rates.map((r) => ({ effectiveFrom: toYmd(r.effectiveFrom), amount: r.amount.toFixed(2) })),
    };
  }

  /** New amounts can only start from a FUTURE month, so past and current months keep the amount they were billed at. */
  async setRate(actor: CurrentUser, input: SetContributionRateInput, client: { ip?: string | null }): Promise<CollectionSettingsDto> {
    if (input.effectiveFrom <= currentMonthIst()) {
      throw new AppError('rate_must_be_future', 'The new amount must start from a month after the current month');
    }
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.contributionRate.findUnique({
        where: { societyId_effectiveFrom: { societyId: actor.societyId, effectiveFrom: toDate(input.effectiveFrom) } },
      });
      const row = await tx.contributionRate.upsert({
        where: { societyId_effectiveFrom: { societyId: actor.societyId, effectiveFrom: toDate(input.effectiveFrom) } },
        update: { amount: new Prisma.Decimal(input.amount), createdBy: actor.id },
        create: { societyId: actor.societyId, effectiveFrom: toDate(input.effectiveFrom), amount: new Prisma.Decimal(input.amount), createdBy: actor.id },
      });
      await this.audit.record(
        {
          societyId: actor.societyId,
          actorUserId: actor.id,
          action: 'settings.contribution_rate',
          recordType: 'contribution_rate',
          recordId: row.id,
          before: existing ? { amount: existing.amount.toFixed(2) } : null,
          after: { effectiveFrom: input.effectiveFrom, amount: row.amount.toFixed(2) },
          ip: client.ip,
        },
        tx,
      );
    });
    return this.get(actor.societyId);
  }

  async setDueDay(actor: CurrentUser, day: number, client: { ip?: string | null }): Promise<CollectionSettingsDto> {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.dueDay(actor.societyId, tx);
      await tx.societySetting.upsert({
        where: { societyId_key: { societyId: actor.societyId, key: 'collection_due_day' } },
        update: { value: day, updatedBy: actor.id },
        create: { societyId: actor.societyId, key: 'collection_due_day', value: day, updatedBy: actor.id },
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'settings.due_day', recordType: 'society_setting', recordId: 'collection_due_day', before: { day: before }, after: { day }, ip: client.ip },
        tx,
      );
    });
    return this.get(actor.societyId);
  }

  async setPenaltyPerDay(actor: CurrentUser, perDay: string, client: { ip?: string | null }): Promise<CollectionSettingsDto> {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.penaltyPerDay(actor.societyId, tx);
      const value = new Prisma.Decimal(perDay).toFixed(2);
      await tx.societySetting.upsert({
        where: { societyId_key: { societyId: actor.societyId, key: 'penalty_per_day' } },
        update: { value, updatedBy: actor.id },
        create: { societyId: actor.societyId, key: 'penalty_per_day', value, updatedBy: actor.id },
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'settings.penalty_per_day', recordType: 'society_setting', recordId: 'penalty_per_day', before: { perDay: before.toFixed(2) }, after: { perDay: value }, ip: client.ip },
        tx,
      );
    });
    return this.get(actor.societyId);
  }
}
